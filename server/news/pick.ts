import type { NewsCard, NewsInterest, NewsInterests, NewsRevision, NewsShelf } from '../../shared/types'
import { clampWeight, MAX_INTERESTS, normalizeQueries } from '../store/news'
import type { FeedItem } from './rss'

/** 棚に出す枚数。探りの枠を含む。 */
export const MIN_CARDS = 3
export const MAX_CARDS = 8

/** 候補に入れる新しさ。when:1d でも前の日の記事が混ざるので、こちらでも切る。 */
const FRESH_MS = 36 * 60 * 60 * 1000

/** 一つの検索・一つの RSS から候補に入れる数と、全体の上限。AI に渡す量を抑える。 */
const PER_QUERY = 6
const PER_FEED = 12
const MAX_CANDIDATES = 150

/** 理由の一言の長さ。カードに一行で収める。 */
const REASON_CHARS = 80

export interface Candidate extends FeedItem {
  /** AI に渡す番号。返事はこの番号だけで受ける。 */
  n: number
  /** 関心の id か RSS の id。 */
  from: string
  fromName: string
  trial: boolean
}

/** 引いた結果の一束。どこから引いたかを付けて渡す。 */
export interface Batch {
  from: string
  fromName: string
  trial: boolean
  /** 検索なら PER_QUERY、RSS なら PER_FEED。 */
  kind: 'query' | 'feed'
  items: FeedItem[]
}

/** 見出しの重なりを見る形。空白と記号を落とす。媒体違いの同じ話を一つにまとめる。 */
export function titleKey(title: string): string {
  return title.normalize('NFKC').replace(/[\s\p{P}\p{S}]/gu, '').toLowerCase()
}

/**
 * 束から候補を作る。古いもの、前の棚に出したもの、重なるものを落とす。
 * 束は呼ぶ側が重みの順に並べておく。上限で切られるのは後ろの束から。
 */
export function buildCandidates(
  batches: Batch[],
  seen: { urls: Set<string>; titles: Set<string> },
  now: Date,
): Candidate[] {
  const urls = new Set(seen.urls)
  const titles = new Set(seen.titles)
  const out: Candidate[] = []

  for (const batch of batches) {
    let taken = 0
    const limit = batch.kind === 'query' ? PER_QUERY : PER_FEED
    for (const item of batch.items) {
      if (taken >= limit || out.length >= MAX_CANDIDATES) break
      // 日付の無い記事は新しさが分からないので落とす。古い記事を今日の話題として出さないため。
      if (!item.publishedAt) continue
      const age = now.getTime() - new Date(item.publishedAt).getTime()
      if (age > FRESH_MS || age < -FRESH_MS) continue
      const key = titleKey(item.title)
      if (!key || urls.has(item.url) || titles.has(key)) continue
      urls.add(item.url)
      titles.add(key)
      out.push({ ...item, n: out.length + 1, from: batch.from, fromName: batch.fromName, trial: batch.trial })
      taken++
    }
  }
  return out
}

/** 前の棚に出したもの。棚の外から同じ記事をもう一度出さない。 */
export function seenOf(shelves: NewsShelf[]): { urls: Set<string>; titles: Set<string> } {
  const urls = new Set<string>()
  const titles = new Set<string>()
  for (const shelf of shelves) {
    for (const card of shelf.cards) {
      urls.add(card.url)
      titles.add(titleKey(card.title))
    }
  }
  return { urls, titles }
}

function record(raw: unknown): Record<string, unknown> {
  return raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {}
}

function str(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

function clip(value: string, chars: number): string {
  const list = [...value]
  return list.length > chars ? `${list.slice(0, chars).join('')}…` : value
}

/** 本文の前後に説明が付いて返ってくることがあるので、最初の { から最後の } までを読む。 */
export function parseJsonObject(raw: string): Record<string, unknown> | null {
  const start = raw.indexOf('{')
  const end = raw.lastIndexOf('}')
  if (start < 0 || end <= start) return null
  try {
    return record(JSON.parse(raw.slice(start, end + 1)))
  } catch {
    return null
  }
}

/**
 * 選んだ番号からカードを作る。URL と見出しは候補から引き直し、AI の書いたものは使わない。
 * 知らない番号と重なった番号は落とす。
 */
export function parsePick(raw: string, candidates: Candidate[]): NewsCard[] {
  const doc = parseJsonObject(raw)
  const rows = Array.isArray(doc?.cards) ? doc.cards : []
  const byNumber = new Map(candidates.map((candidate) => [candidate.n, candidate]))
  const used = new Set<number>()
  const cards: NewsCard[] = []

  for (const value of rows) {
    if (cards.length >= MAX_CARDS) break
    const row = record(value)
    const n = typeof row.n === 'number' ? row.n : Number(row.n)
    const candidate = byNumber.get(n)
    if (!candidate || used.has(n)) continue
    used.add(n)
    cards.push({
      id: crypto.randomUUID().slice(0, 8),
      title: candidate.title,
      url: candidate.url,
      source: candidate.source,
      publishedAt: candidate.publishedAt,
      excerpt: candidate.excerpt,
      reason: clip(str(row.reason), REASON_CHARS),
      group: clip(str(row.group), 20) || candidate.fromName,
      from: candidate.from,
      explore: row.explore === true || candidate.trial,
    })
  }
  return cards
}

/** 初回の帳面の種。名前の重なりは落とす。 */
export function parseSeed(raw: string, now: Date): NewsInterest[] {
  const doc = parseJsonObject(raw)
  const rows = Array.isArray(doc?.interests) ? doc.interests : []
  const names = new Set<string>()
  const out: NewsInterest[] = []
  for (const value of rows) {
    const row = record(value)
    const name = clip(str(row.name), 40)
    if (!name || names.has(name)) continue
    names.add(name)
    const queries = normalizeQueries(row.queries)
    out.push({
      id: crypto.randomUUID().slice(0, 8),
      name,
      queries: queries.length > 0 ? queries : [name],
      weight: clampWeight(row.weight),
      trial: row.trial === true,
      origin: '初めの見立て',
      addedAt: now.toISOString(),
    })
  }
  return out.slice(0, MAX_INTERESTS)
}

/** 関心ごとの一週間の手応え。日曜の直しに渡す。 */
export interface InterestStats {
  /** 棚を開いた日に出たカードの数。開いていない日の分は数えない。 */
  shown: number
  opened: number
  more: number
  less: number
  talked: number
}

export function interestStats(shelves: NewsShelf[]): Map<string, InterestStats> {
  const stats = new Map<string, InterestStats>()
  for (const shelf of shelves) {
    if (!shelf.viewedAt) continue
    for (const card of shelf.cards) {
      const row = stats.get(card.from) ?? { shown: 0, opened: 0, more: 0, less: 0, talked: 0 }
      row.shown++
      if (card.openedAt) row.opened++
      if (card.reaction === 'more') row.more++
      if (card.reaction === 'less') row.less++
      if (card.talkedTopic) row.talked++
      stats.set(card.from, row)
    }
  }
  return stats
}

/**
 * 日曜の直しを帳面に当てる。返すのは新しい帳面と、一件ずつ戻せる記録。
 * 知らない id への直しは落とす。上限を超える追加も落とす。
 */
export function applyChanges(
  raw: string,
  book: NewsInterests,
  now: Date,
): { book: NewsInterests; revisions: NewsRevision[] } {
  const doc = parseJsonObject(raw)
  const rows = Array.isArray(doc?.changes) ? doc.changes : []
  const interests = book.interests.map((interest) => ({ ...interest, queries: [...interest.queries] }))
  const revisions: NewsRevision[] = []
  const at = now.toISOString()

  const revision = (kind: NewsRevision['kind'], before: NewsInterest | null, after: NewsInterest | null, reason: string) =>
    revisions.push({
      id: crypto.randomUUID().slice(0, 8),
      at,
      kind,
      before: before ? { ...before, queries: [...before.queries] } : null,
      after: after ? { ...after, queries: [...after.queries] } : null,
      reason: clip(reason, 120),
    })

  for (const value of rows) {
    const row = record(value)
    const reason = str(row.reason)

    if (row.type === 'add') {
      const name = clip(str(row.name), 40)
      if (!name || interests.length >= MAX_INTERESTS) continue
      if (interests.some((interest) => interest.name === name)) continue
      const queries = normalizeQueries(row.queries)
      const added: NewsInterest = {
        id: crypto.randomUUID().slice(0, 8),
        name,
        queries: queries.length > 0 ? queries : [name],
        weight: clampWeight(row.weight, 0.3),
        trial: row.trial !== false,
        origin: clip(reason, 80) || '日曜の直し',
        addedAt: at,
      }
      interests.push(added)
      revision('add', null, added, reason)
      continue
    }

    const index = interests.findIndex((interest) => interest.id === str(row.id))
    if (index < 0) continue
    const before = interests[index]!

    if (row.type === 'remove') {
      interests.splice(index, 1)
      revision('remove', before, null, reason)
      continue
    }

    if (row.type === 'update') {
      const queries = normalizeQueries(row.queries)
      const after: NewsInterest = {
        ...before,
        weight: 'weight' in row ? clampWeight(row.weight, before.weight) : before.weight,
        queries: queries.length > 0 ? queries : before.queries,
        trial: typeof row.trial === 'boolean' ? row.trial : before.trial,
      }
      const same =
        after.weight === before.weight &&
        after.trial === before.trial &&
        after.queries.join('\n') === before.queries.join('\n')
      if (same) continue
      interests[index] = after
      revision('update', before, after, reason)
    }
  }

  return { book: { ...book, interests }, revisions }
}

/**
 * 一件の直しを戻す。足した関心は消し、消した関心は戻し、直した関心は前の値に戻す。
 * そのあと手で直した値があっても、戻すのは記録の前の値。
 */
export function revertRevision(book: NewsInterests, revision: NewsRevision): NewsInterests {
  const interests = book.interests.filter((interest) =>
    revision.kind === 'add' ? interest.id !== revision.after?.id : true,
  )
  if (revision.kind === 'remove' && revision.before) {
    if (!interests.some((interest) => interest.id === revision.before!.id)) interests.push(revision.before)
  }
  if (revision.kind === 'update' && revision.before) {
    const index = interests.findIndex((interest) => interest.id === revision.before!.id)
    if (index >= 0) interests[index] = revision.before
  }
  return { ...book, interests }
}
