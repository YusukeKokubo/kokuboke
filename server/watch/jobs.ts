import { createHash } from 'node:crypto'
import fs from 'node:fs/promises'
import type { Watch, WatchHit, WatchHitItem, WatchItem, WatchWork } from '../../shared/types'
import { localTime } from '../../shared/date'
import { collectAgent, resolveModel, unfence } from '../agent'
import { limiter } from '../agent/queue'
import { parseJsonObject } from '../news/pick'
import { notifyUser } from '../push/notify'
import { watchDir, type UserName } from '../store/paths'
import {
  appendHit,
  changeWatch,
  clearWatchState,
  isHttpUrl,
  nameOf,
  readWatches,
  readWatchState,
  rememberItems,
  updateWatchState,
  type KnownItem,
} from '../store/watch'
import { readPage, type PageText } from './page'
import { MAX_ITEMS, findPrompt, judgePrompt, watchSystemPrompt } from './prompt'

/** ページを探すのは Web を何度も引くので長めに待つ。読むほうは材料を全部渡すので短い。 */
const FIND_TIMEOUT_MS = 10 * 60 * 1000
const JUDGE_TIMEOUT_MS = 5 * 60 * 1000

/** 通知の本文に載せる長さ。 */
const PUSH_BODY_CHARS = 100

/** 一回に知らせる数の上限。多すぎると読まれない。 */
const MAX_HITS = 5

const WEEKDAYS = ['日', '月', '火', '水', '木', '金', '土']

function nowLabel(at: Date): string {
  return `${at.getFullYear()}年${at.getMonth() + 1}月${at.getDate()}日（${WEEKDAYS[at.getDay()]}）${localTime(at)}`
}

export function watchPath(user: UserName): string {
  return `/user/${encodeURIComponent(user)}/watch`
}

function clip(text: string, limit: number): string {
  return [...text.replace(/\s+/g, ' ').trim()].slice(0, limit).join('')
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function record(raw: unknown): Record<string, unknown> {
  return raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {}
}

/** CLI を回す。作業ディレクトリは watch/ にして、人格の AGENTS.md は親から読ませる。 */
async function runWatchAgent(user: UserName, prompt: string, options: { web: boolean; timeoutMs: number }): Promise<string> {
  const cwd = watchDir(user)
  await fs.mkdir(cwd, { recursive: true })
  const release = await limiter.acquireWhenFree(user)
  try {
    return unfence(
      await collectAgent(resolveModel(), {
        cwd,
        prompt,
        systemPrompt: watchSystemPrompt(user),
        signal: AbortSignal.timeout(options.timeoutMs),
        noWeb: !options.web,
      }),
    )
  } finally {
    release()
  }
}

// --- 見に行くページを決める ---

export interface PageCandidate {
  url: string
  why: string
}

export function parseFind(raw: string): { name: string; pages: PageCandidate[] } {
  const doc = parseJsonObject(raw)
  const pages: PageCandidate[] = []
  for (const value of Array.isArray(doc?.pages) ? doc.pages : []) {
    const row = record(value)
    const url = typeof row.url === 'string' ? row.url.trim() : ''
    if (!isHttpUrl(url) || pages.some((page) => page.url === url)) continue
    pages.push({ url, why: clip(typeof row.why === 'string' ? row.why : '', 60) })
    if (pages.length >= 3) break
  }
  return { name: clip(typeof doc?.name === 'string' ? doc.name : '', 20), pages }
}

/**
 * AI に Web を探させて、見に行くページを決める。候補を順に開き、本文が読めた最初の一つにする。
 * 名前は、本人が付けていなければ AI の付けたものにする。ページが変わるので覚えは消す。
 */
export async function findPage(user: UserName, watch: Watch, now = new Date()): Promise<Watch> {
  const at = now.toISOString()
  try {
    const { name, pages } = parseFind(await runWatchAgent(user, findPrompt(watch, nowLabel(now)), { web: true, timeoutMs: FIND_TIMEOUT_MS }))
    if (pages.length === 0) throw new Error('見に行くページが見つからんかった')
    const failures: string[] = []
    for (const page of pages) {
      try {
        await readPage(page.url)
      } catch (error) {
        failures.push(`${page.url}: ${messageOf(error)}`)
        continue
      }
      const autoName = watch.name === nameOf(watch.request)
      const next = await changeWatch(user, watch.id, (current) => ({
        ...current,
        url: page.url,
        urlNote: page.why,
        name: autoName && name ? name : current.name,
      }))
      await clearWatchState(user, watch.id)
      console.log(`[watch] ${user} の「${next.name}」の見に行くページを決めた（候補 ${pages.length} の ${failures.length + 1} 番目）`)
      return next
    }
    console.warn(`[watch] ${user} の「${watch.name}」の候補がどれも読めんかった\n  ${failures.join('\n  ')}`)
    throw new Error('AI が挙げたページがどれも読めんかった。頼みごとにサイトの名前を入れると当たりやすいよ')
  } catch (error) {
    // 見た時刻だけ進める。すぐに探し直して CLI を回し続けないため。
    await updateWatchState(user, watch.id, (state) => ({ ...state, checkedAt: at, error: messageOf(error) }))
    throw error
  }
}

// --- 見に行って比べる ---

function keyOf(title: string, url: string | null): string {
  return url ?? `title:${title.normalize('NFKC').replace(/\s+/g, '')}`
}

function priceOf(value: unknown): number | null {
  const price = typeof value === 'number' ? value : Number(String(value ?? '').replace(/[,円\s]/g, ''))
  return Number.isFinite(price) && price > 0 ? Math.round(price) : null
}

/**
 * AI の返事を読む。リンクは札からページにあった URL を引き、無い札は捨てる。
 * 知らせるのは、覚えに無いものと、覚えより安くなったものだけ。AI が同じものをまた選んでも、ここで止める。
 */
export function parseJudge(
  raw: string,
  page: PageText,
  known: Record<string, KnownItem>,
  watch: Watch,
  now: Date,
): { items: WatchItem[]; hit: WatchHit | null } {
  const doc = parseJsonObject(raw)
  if (!doc || !Array.isArray(doc.items)) throw new Error('AI の返事が読めんかった')

  const items: WatchItem[] = []
  const indexOf = new Map<number, number>()
  doc.items.slice(0, MAX_ITEMS).forEach((value, index) => {
    const row = record(value)
    const title = clip(typeof row.title === 'string' ? row.title : '', 80)
    if (!title) return
    const url = (typeof row.link === 'string' && page.links.get(row.link.trim())) || null
    const key = keyOf(title, url)
    if (items.some((item) => item.key === key)) return
    indexOf.set(index + 1, items.length)
    items.push({
      key,
      title,
      url,
      price: priceOf(row.price),
      priceLabel: clip(typeof row.price_label === 'string' ? row.price_label : '', 60),
    })
  })

  const picked: WatchHitItem[] = []
  for (const value of Array.isArray(doc.hits) ? doc.hits : []) {
    if (picked.length >= MAX_HITS) break
    const row = record(value)
    const at = indexOf.get(typeof row.n === 'number' ? row.n : Number(row.n))
    const item = at === undefined ? undefined : items[at]
    if (!item || picked.some((hit) => hit.key === item.key)) continue
    const before = known[item.key]
    const cheaper = before && item.price !== null && before.price !== null && item.price < before.price
    if (before && !cheaper) continue
    picked.push({ ...item, previousPrice: cheaper ? before.price : null, reason: clip(typeof row.reason === 'string' ? row.reason : '', 80) })
  }

  if (picked.length === 0) return { items, hit: null }
  const fallback = `${picked[0]!.title}${picked.length > 1 ? `ほか ${picked.length - 1} 件` : ''}`
  return {
    items,
    hit: {
      id: crypto.randomUUID().slice(0, 8),
      watchId: watch.id,
      watchName: watch.name,
      at: now.toISOString(),
      headline: clip(typeof doc.headline === 'string' ? doc.headline : '', 80) || fallback,
      items: picked,
    },
  }
}

/**
 * 一件の見張りを見る。知らせたらその記録を返す。
 *
 * 読めなかったときと AI が失敗したときは、覚えを直さずに投げる。
 * 覚えを進めてしまうと、その回の値下がりを次の回にはもう「前と同じ」と見てしまう。
 */
export async function checkWatch(user: UserName, watch: Watch, now = new Date()): Promise<WatchHit | null> {
  if (!watch.url) throw new Error('見に行くページがまだ決まっとらん')
  const at = now.toISOString()
  const fail = async (message: string, error: unknown): Promise<never> => {
    await updateWatchState(user, watch.id, (state) => ({ ...state, checkedAt: at, error: message }))
    throw error
  }

  const page = await readPage(watch.url).catch((error: unknown) => fail(messageOf(error), error))
  const textHash = createHash('sha256').update(page.text).digest('hex').slice(0, 16)
  const state = await readWatchState(user, watch.id)
  if (state.textHash === textHash) {
    await updateWatchState(user, watch.id, (current) => ({ ...current, checkedAt: at, error: null }))
    console.log(`[watch] ${user} の「${watch.name}」: 本文が前と同じ`)
    return null
  }

  const raw = await runWatchAgent(user, judgePrompt({ watch, now: nowLabel(now), page, known: state.known }), {
    web: false,
    timeoutMs: JUDGE_TIMEOUT_MS,
  }).catch((error: unknown) => fail('AI が読めんかった', error))
  const { items, hit } = await Promise.resolve()
    .then(() => parseJudge(raw, page, state.known, watch, now))
    .catch((error: unknown) => fail(messageOf(error), error))

  // 見ている間にページが探し直されたり、消されたりしていたら、古いページの覚えは残さない。
  const latest = (await readWatches(user)).find((row) => row.id === watch.id)
  if (!latest || latest.url !== watch.url) return null

  await updateWatchState(user, watch.id, (current) => ({
    checkedAt: at,
    error: null,
    textHash,
    items,
    known: rememberItems(current.known, items, now),
  }))
  console.log(`[watch] ${user} の「${watch.name}」: ${items.length} 件、知らせる ${hit?.items.length ?? 0}`)

  if (hit) {
    await appendHit(user, hit)
    const sent = await notifyUser({
      recipient: user,
      title: watch.name,
      body: clip(hit.headline, PUSH_BODY_CHARS),
      path: watchPath(user),
    })
    console.log(`[watch] ${user} に「${watch.name}」を知らせた（端末 ${sent}）`)
  }
  return hit
}

// --- 重ならないように回す ---

/** やっとる最中の見張り。見回りと画面からの頼みを重ねない。 */
const working = new Map<string, WatchWork>()

function workKey(user: UserName, id: string): string {
  return `${user}/${id}`
}

export function workOf(user: UserName, id: string): WatchWork | null {
  return working.get(workKey(user, id)) ?? null
}

/**
 * 見る。ページがまだ決まっていなければ（または refind なら）先に探す。
 * もうやっとる最中なら何もせず false。
 */
export async function runWatch(user: UserName, watch: Watch, options: { refind?: boolean; now?: Date } = {}): Promise<boolean> {
  const key = workKey(user, watch.id)
  if (working.has(key)) return false
  const now = options.now ?? new Date()
  try {
    let current = watch
    if (options.refind || !current.url) {
      working.set(key, 'finding')
      current = await findPage(user, current, now)
    }
    working.set(key, 'checking')
    await checkWatch(user, current, now)
    return true
  } finally {
    working.delete(key)
  }
}

/** 画面から頼まれた分。CLI を待つと数分かかり、前段の Cloudflare が先に切るので、裏で回す。 */
export function startWatch(user: UserName, watch: Watch, options: { refind?: boolean } = {}): void {
  void runWatch(user, watch, options).catch((error) =>
    console.error(`[watch] ${user} の「${watch.name}」を見られませんでした（手で頼んだ分）`, error),
  )
}
