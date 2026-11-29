import fs from 'node:fs/promises'
import type { Message, NewsCard, NewsInterests, NewsShelf } from '../../shared/types'
import { localTime } from '../../shared/date'
import { collectAgent, resolveModel, unfence } from '../agent'
import { limiter } from '../agent/queue'
import { diaryDateOf } from '../diary/clock'
import { recentConversations, recentNames } from '../diary/jobs'
import { BadRequestError, NotFoundError } from '../errors'
import { notifyUser } from '../push/notify'
import { appendMessage } from '../store/log'
import {
  appendRevisions,
  readInterests,
  readRevisions,
  readShelf,
  recentShelves,
  updateCard,
  updateShelf,
  writeInterests,
} from '../store/news'
import { newsDir, type UserName } from '../store/paths'
import { listTags } from '../store/tag'
import { createTopic, resolveTopic } from '../store/topic'
import { readProfile } from '../store/user'
import {
  applyChanges,
  buildCandidates,
  interestStats,
  parsePick,
  parseSeed,
  revertRevision,
  seenOf,
  type Batch,
} from './pick'
import { evolvePrompt, newsSystemPrompt, pickPrompt, seedPrompt, type Clues } from './prompt'
import { fetchOgp, restoreTitle } from './ogp'
import { bingNewsUrl, fetchFeed } from './rss'

/** CLI を待つ上限。候補が多いぶん問いかけより長めに取る。 */
const AGENT_TIMEOUT_MS = 4 * 60 * 1000

/** 朝に引く関心の数。重みの順に上から。様子見は別に数える。 */
const MAX_PULLED = 12
const MAX_PULLED_TRIALS = 4

/** RSS と元記事を同時に引く数。検索側に弾かれないよう控えめにする。 */
const FETCH_PARALLEL = 3

/** 前に出した記事を除くのに見る棚の日数と、日曜の直しに渡す日数。 */
const SEEN_DAYS = 14
const EVOLVE_DAYS = 7

/** 通知の本文に載せる長さ。 */
const PUSH_BODY_CHARS = 100

const WEEKDAYS = ['日', '月', '火', '水', '木', '金', '土']

function nowLabel(at: Date): string {
  return `${at.getMonth() + 1}月${at.getDate()}日（${WEEKDAYS[at.getDay()]}）${localTime(at)}`
}

export function newsPath(user: UserName): string {
  return `/user/${encodeURIComponent(user)}/news`
}

async function cluesOf(user: UserName, now: Date): Promise<Clues> {
  return {
    profile: await readProfile(user),
    tags: (await listTags(user)).map((tag) => ({ name: tag.name, group: tag.group })),
    recentNames: await recentNames(user, now),
    recent: await recentConversations(user, now),
  }
}

/**
 * CLI を回す。作業ディレクトリは news/ にして、人格の AGENTS.md は親から読ませる。
 * 材料は全部プロンプトに入れてあるので、Web は塞ぐ。
 */
async function runNewsAgent(user: UserName, prompt: string): Promise<string> {
  const cwd = newsDir(user)
  await fs.mkdir(cwd, { recursive: true })
  const release = await limiter.acquireWhenFree(user)
  try {
    return unfence(
      await collectAgent(resolveModel(), {
        cwd,
        prompt,
        systemPrompt: newsSystemPrompt(user),
        signal: AbortSignal.timeout(AGENT_TIMEOUT_MS),
        noWeb: true,
      }),
    )
  } finally {
    release()
  }
}

/** 帳面が空なら、会話の手がかりから最初の見立てを作る。 */
async function ensureInterests(user: UserName, now: Date, clues: Clues): Promise<NewsInterests> {
  const book = await readInterests(user)
  if (book.interests.length > 0 || book.feeds.length > 0) return book

  const seeded = parseSeed(await runNewsAgent(user, seedPrompt(clues)), now)
  if (seeded.length === 0) throw new Error('関心の帳面の種を作れませんでした')
  const next = { ...book, interests: seeded }
  await writeInterests(user, next)
  await appendRevisions(
    user,
    seeded.map((interest) => ({
      id: crypto.randomUUID().slice(0, 8),
      at: now.toISOString(),
      kind: 'add' as const,
      before: null,
      after: interest,
      reason: '最初の見立て',
    })),
  )
  console.log(`[news] ${user} の帳面の種を作った（${seeded.length} 件）`)
  return next
}

/** 並べたものを、同時に引く数を抑えて順に引く。結果の並びは入力と同じ。 */
async function fetchAll<T>(jobs: (() => Promise<T>)[]): Promise<T[]> {
  const out: T[] = new Array(jobs.length)
  let next = 0
  const worker = async () => {
    while (next < jobs.length) {
      const index = next++
      out[index] = await jobs[index]!()
    }
  }
  await Promise.all(Array.from({ length: Math.min(FETCH_PARALLEL, jobs.length) }, worker))
  return out
}

/** 帳面から引く。束は重みの順で、候補の上限で切られるのは軽い関心から。 */
async function pullBatches(book: NewsInterests): Promise<Batch[]> {
  const sorted = [...book.interests].sort((a, b) => b.weight - a.weight)
  const pulled = [
    ...sorted.filter((interest) => !interest.trial).slice(0, MAX_PULLED),
    ...sorted.filter((interest) => interest.trial).slice(0, MAX_PULLED_TRIALS),
  ]

  const jobs: (() => Promise<Batch>)[] = []
  for (const interest of pulled) {
    for (const query of interest.queries) {
      jobs.push(async () => ({
        from: interest.id,
        fromName: interest.name,
        trial: interest.trial,
        kind: 'query',
        items: await fetchFeed(bingNewsUrl(query)),
      }))
    }
  }
  for (const feed of book.feeds) {
    jobs.push(async () => ({ from: feed.id, fromName: feed.name, trial: false, kind: 'feed', items: await fetchFeed(feed.url) }))
  }
  return fetchAll(jobs)
}

/** RSS の画像は http で来ることがある（Bing の News:Image）。https のページに出すので寄せる。 */
function httpsOf(url: string | null | undefined): string | null {
  return url ? url.replace(/^http:\/\//, 'https://') : null
}

/**
 * 選んだカードの元記事を開いて、OGP の画像と、切れた見出しの元を取る。
 * 引けなかったカードは RSS の画像と見出しのまま。
 */
async function withOgp(cards: NewsCard[]): Promise<NewsCard[]> {
  const ogps = await fetchAll(cards.map((card) => () => fetchOgp(card.url)))
  let found = 0
  const out = cards.map((card, index) => {
    const ogp = ogps[index]!
    if (ogp.image) found++
    return { ...card, title: restoreTitle(card.title, ogp.title, card.source), image: ogp.image ?? httpsOf(card.image) }
  })
  console.log(`[news] OGP の画像 ${found} / ${cards.length} 枚`)
  return out
}

/**
 * 今日の棚を作る。push はしない（届けるのは見回りが時刻を見て決める）。
 * 候補が一件も無い、または AI が一枚も選ばなかったら投げる。空の棚は残さない。
 */
export async function buildShelf(user: UserName, now = new Date()): Promise<NewsShelf> {
  const date = diaryDateOf(now)
  const clues = await cluesOf(user, now)
  const book = await ensureInterests(user, now, clues)

  const batches = await pullBatches(book)
  const empty = batches.filter((batch) => batch.items.length === 0).length
  // 今日の棚は作り直す対象なので、前に出したものには数えない。
  const earlier = (await recentShelves(user, SEEN_DAYS + 1)).filter((shelf) => shelf.date !== date)
  const candidates = buildCandidates(batches, seenOf(earlier), now)
  console.log(`[news] ${user}: RSS ${batches.length} 本（空 ${empty}）から候補 ${candidates.length} 件`)
  if (candidates.length === 0) throw new Error('候補が一件も引けませんでした')

  const raw = await runNewsAgent(user, pickPrompt({ now: nowLabel(now), clues, interests: book.interests, candidates }))
  const picked = parsePick(raw, candidates)
  if (picked.length === 0) throw new Error('AI が一枚も選びませんでした')
  const cards = await withOgp(picked)

  // 作っている間に画面から開かれたり、前の棚が残っていたりしても、届けた印と開いた印は守る。
  const shelf = (await updateShelf(user, date, (previous) => {
    const next: NewsShelf = { date, builtAt: new Date().toISOString(), cards }
    if (previous?.delivered) next.delivered = previous.delivered
    if (previous?.viewedAt) next.viewedAt = previous.viewedAt
    return next
  }))!
  console.log(`[news] ${user} の ${date} の棚を作った（${cards.length} 枚）`)
  return shelf
}

/** 朝の一通。いちばん上の一枚の見出しと、ほかの枚数。 */
export async function deliverShelf(user: UserName, shelf: NewsShelf): Promise<number> {
  const [lead, ...rest] = shelf.cards
  if (!lead) return 0
  const body = [...`${lead.title}${rest.length > 0 ? `（ほか ${rest.length} 件）` : ''}`].slice(0, PUSH_BODY_CHARS).join('')
  return notifyUser({ recipient: user, title: '今朝のニュース', body, path: newsPath(user) })
}

/** 日曜の直し。開いた棚が一つも無い週は直さない（反応が無いのか、見ていないのか分からない）。 */
export async function evolveInterests(user: UserName, now = new Date()): Promise<number> {
  const today = diaryDateOf(now)
  const book = await readInterests(user)
  const shelves = await recentShelves(user, EVOLVE_DAYS)
  const finish = async (next: NewsInterests) => writeInterests(user, { ...next, evolvedOn: today })

  if (book.interests.length === 0 || !shelves.some((shelf) => shelf.viewedAt)) {
    await finish(book)
    console.log(`[news] ${user} はこの一週間棚を開いていないので、帳面は直さない`)
    return 0
  }

  const raw = await runNewsAgent(
    user,
    evolvePrompt({ clues: await cluesOf(user, now), interests: book.interests, stats: interestStats(shelves), shelves }),
  )
  const { book: next, revisions } = applyChanges(raw, book, now)
  await finish(next)
  await appendRevisions(user, revisions)
  console.log(`[news] ${user} の帳面を直した（${revisions.length} 件）`)
  return revisions.length
}

/** 一件の直しを戻す。戻した印は同じ id の行を足して残す。 */
export async function revertNewsRevision(user: UserName, id: string): Promise<NewsInterests> {
  const revision = (await readRevisions(user, 500)).find((row) => row.id === id)
  if (!revision) throw new NotFoundError('その直しは見つからないよ')
  if (revision.revertedAt) throw new BadRequestError('もう戻してあるよ')
  const book = revertRevision(await readInterests(user), revision)
  await writeInterests(user, book)
  await appendRevisions(user, [{ ...revision, revertedAt: new Date().toISOString() }])
  return book
}

/**
 * 「この話をする」。カードを最初の発言として置いた会話を作り、その id を返す。
 * 同じカードから二度目は、前に作った会話がまだあればそちらを返す。
 */
export async function talkAbout(user: UserName, date: string, cardId: string): Promise<string> {
  const shelf = await readShelf(user, date)
  const card = shelf?.cards.find((item) => item.id === cardId)
  if (!card) throw new NotFoundError('そのカードは見つからないよ')
  if (card.talkedTopic && (await resolveTopic(user, card.talkedTopic))) return card.talkedTopic

  const topic = await createTopic(user, { name: [...card.title].slice(0, 40).join('') })
  const found = await resolveTopic(user, topic.slug)
  if (!found) throw new Error('作った会話が見つかりません')
  const lines = [
    `今朝のまとめから: [${card.title}](${card.url})（${card.source}）`,
    card.excerpt ? `\n> ${card.excerpt}` : '',
    '\nこの話、どう思う？',
  ]
  const message: Message = {
    id: crypto.randomUUID(),
    role: 'assistant',
    text: lines.join('\n').trim(),
    images: [],
    at: new Date().toISOString(),
  }
  await appendMessage(user, found.folder, message)
  await updateCard(user, date, cardId, (item) => {
    item.talkedTopic = topic.slug
  })
  return topic.slug
}

/** 画面から頼まれて作っている人。CLI を待つと数分かかり、前段の Cloudflare が先に切るので、裏で作る。 */
const building = new Set<string>()

export function isBuilding(user: UserName): boolean {
  return building.has(user)
}

/** 裏で今日の棚を作り直す。もう作っている最中なら何もしない。届けた印は残すので、二通目は鳴らない。 */
export function startBuild(user: UserName): boolean {
  if (building.has(user)) return false
  building.add(user)
  void buildShelf(user)
    .catch((error) => console.error(`[news] ${user} の棚を作れませんでした（手で頼んだ分）`, error))
    .finally(() => building.delete(user))
  return true
}
