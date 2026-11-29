import fs from 'node:fs/promises'
import path from 'node:path'
import type {
  NewsCard,
  NewsFeed,
  NewsInterest,
  NewsInterests,
  NewsRevision,
  NewsSettings,
  NewsShelf,
} from '../../shared/types'
import { BadRequestError } from '../errors'
import { isDiaryDate } from './diary'
import { newsDir, type UserName } from './paths'

/** 既定は止めておく。棚の画面で本人がオンにする。 */
export const DEFAULT_NEWS_SETTINGS: NewsSettings = { enabled: false, hour: 7 }

/** 関心の数の上限。多すぎると朝に引く RSS の数が膨らむ。 */
export const MAX_INTERESTS = 30
export const MAX_QUERIES = 3
export const MAX_FEEDS = 20

function settingsFile(user: UserName): string {
  return path.join(newsDir(user), 'settings.json')
}

function interestsFile(user: UserName): string {
  return path.join(newsDir(user), 'interests.json')
}

function shelvesDir(user: UserName): string {
  return path.join(newsDir(user), 'shelves')
}

function shelfFile(user: UserName, date: string): string {
  return path.join(shelvesDir(user), `${date}.json`)
}

function revisionsFile(user: UserName): string {
  return path.join(newsDir(user), 'revisions.jsonl')
}

async function readJsonFile(file: string): Promise<unknown> {
  try {
    return JSON.parse(await fs.readFile(file, 'utf8')) as unknown
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code
    if (code === 'ENOENT' || error instanceof SyntaxError) return null
    throw error
  }
}

async function writeJsonFile(file: string, value: unknown): Promise<void> {
  await fs.mkdir(path.dirname(file), { recursive: true })
  await fs.writeFile(file, JSON.stringify(value, null, 2) + '\n')
}

function record(raw: unknown): Record<string, unknown> {
  return raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {}
}

function str(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

// --- 設定 ---

export function normalizeNewsSettings(raw: unknown): NewsSettings {
  const row = record(raw)
  const hour = typeof row.hour === 'number' && Number.isInteger(row.hour) && row.hour >= 5 && row.hour <= 11
  return { enabled: row.enabled === true, hour: hour ? (row.hour as number) : DEFAULT_NEWS_SETTINGS.hour }
}

/** 画面から来た値。直さずに弾く。 */
export function assertNewsSettings(raw: unknown): NewsSettings {
  const row = record(raw)
  if (typeof row.enabled !== 'boolean') throw new BadRequestError('設定の形が不正です')
  if (typeof row.hour !== 'number' || !Number.isInteger(row.hour) || row.hour < 5 || row.hour > 11) {
    throw new BadRequestError('届ける時刻は 5〜11 時から選んでね')
  }
  return { enabled: row.enabled, hour: row.hour }
}

export async function readNewsSettings(user: UserName): Promise<NewsSettings> {
  return normalizeNewsSettings(await readJsonFile(settingsFile(user)))
}

export async function writeNewsSettings(user: UserName, settings: NewsSettings): Promise<void> {
  await writeJsonFile(settingsFile(user), settings)
}

// --- 関心の帳面 ---

export function clampWeight(value: unknown, fallback = 0.5): number {
  if (typeof value !== 'number' || Number.isNaN(value)) return fallback
  return Math.round(Math.min(1, Math.max(0, value)) * 100) / 100
}

export function normalizeQueries(raw: unknown): string[] {
  if (!Array.isArray(raw)) return []
  const out: string[] = []
  for (const value of raw) {
    const query = str(value).replace(/\s+/g, ' ').slice(0, 60)
    if (query && !out.includes(query)) out.push(query)
  }
  return out.slice(0, MAX_QUERIES)
}

function normalizeInterest(raw: unknown): NewsInterest | null {
  const row = record(raw)
  const name = str(row.name).slice(0, 40)
  if (!name) return null
  const queries = normalizeQueries(row.queries)
  return {
    id: str(row.id) || crypto.randomUUID().slice(0, 8),
    name,
    queries: queries.length > 0 ? queries : [name],
    weight: clampWeight(row.weight),
    trial: row.trial === true,
    origin: str(row.origin).slice(0, 80),
    addedAt: str(row.addedAt) || new Date().toISOString(),
  }
}

function isHttpUrl(value: string): boolean {
  try {
    const url = new URL(value)
    return url.protocol === 'https:' || url.protocol === 'http:'
  } catch {
    return false
  }
}

function normalizeFeed(raw: unknown): NewsFeed | null {
  const row = record(raw)
  const url = str(row.url)
  if (!isHttpUrl(url)) return null
  return {
    id: str(row.id) || crypto.randomUUID().slice(0, 8),
    name: str(row.name).slice(0, 40) || new URL(url).hostname,
    url,
  }
}

export function normalizeInterests(raw: unknown): NewsInterests {
  const row = record(raw)
  const interests = (Array.isArray(row.interests) ? row.interests : [])
    .map(normalizeInterest)
    .filter((item): item is NewsInterest => item !== null)
    .slice(0, MAX_INTERESTS)
  const feeds = (Array.isArray(row.feeds) ? row.feeds : [])
    .map(normalizeFeed)
    .filter((item): item is NewsFeed => item !== null)
    .slice(0, MAX_FEEDS)
  const evolvedOn = str(row.evolvedOn)
  return { interests, feeds, evolvedOn: isDiaryDate(evolvedOn) ? evolvedOn : null }
}

/** 画面から来た帳面。名前の無い関心や URL でない RSS は黙って落とさずに弾く。 */
export function assertInterests(raw: unknown, current: NewsInterests): NewsInterests {
  const row = record(raw)
  if (!Array.isArray(row.interests) || !Array.isArray(row.feeds)) throw new BadRequestError('帳面の形が不正です')
  if (row.interests.length > MAX_INTERESTS) throw new BadRequestError(`関心は ${MAX_INTERESTS} 件までだよ`)
  if (row.feeds.length > MAX_FEEDS) throw new BadRequestError(`RSS は ${MAX_FEEDS} 件までだよ`)
  for (const item of row.interests) {
    if (!str(record(item).name)) throw new BadRequestError('名前の無い関心があるよ')
  }
  for (const item of row.feeds) {
    if (!isHttpUrl(str(record(item).url))) throw new BadRequestError('RSS の URL が読めないよ')
  }
  return { ...normalizeInterests(row), evolvedOn: current.evolvedOn }
}

export async function readInterests(user: UserName): Promise<NewsInterests> {
  return normalizeInterests(await readJsonFile(interestsFile(user)))
}

export async function writeInterests(user: UserName, interests: NewsInterests): Promise<void> {
  await writeJsonFile(interestsFile(user), interests)
}

// --- 棚 ---

function normalizeCard(raw: unknown): NewsCard | null {
  const row = record(raw)
  const id = str(row.id)
  const title = str(row.title)
  const url = str(row.url)
  if (!id || !title || !isHttpUrl(url)) return null
  const card: NewsCard = {
    id,
    title,
    url,
    source: str(row.source),
    publishedAt: str(row.publishedAt) || null,
    excerpt: str(row.excerpt) || null,
    // 前の棚には画像が無い。画面に出すので http(s) のものだけ通す。
    image: isHttpUrl(str(row.image)) ? str(row.image) : null,
    group: str(row.group),
    from: str(row.from),
    explore: row.explore === true,
  }
  if (row.reaction === 'more' || row.reaction === 'less') card.reaction = row.reaction
  if (str(row.openedAt)) card.openedAt = str(row.openedAt)
  if (str(row.talkedTopic)) card.talkedTopic = str(row.talkedTopic)
  return card
}

export async function readShelf(user: UserName, date: string): Promise<NewsShelf | null> {
  if (!isDiaryDate(date)) return null
  const row = record(await readJsonFile(shelfFile(user, date)))
  if (str(row.date) !== date) return null
  const delivered = record(row.delivered)
  const shelf: NewsShelf = {
    date,
    builtAt: str(row.builtAt),
    cards: (Array.isArray(row.cards) ? row.cards : [])
      .map(normalizeCard)
      .filter((card): card is NewsCard => card !== null),
  }
  if (str(delivered.at)) shelf.delivered = { at: str(delivered.at), skipped: delivered.skipped === true }
  if (str(row.viewedAt)) shelf.viewedAt = str(row.viewedAt)
  return shelf
}

export async function writeShelf(user: UserName, shelf: NewsShelf): Promise<void> {
  await writeJsonFile(shelfFile(user, shelf.date), shelf)
}

/** 棚のある日を新しい順に。 */
export async function listShelfDates(user: UserName): Promise<string[]> {
  try {
    const names = await fs.readdir(shelvesDir(user))
    return names
      .filter((name) => name.endsWith('.json'))
      .map((name) => name.slice(0, -'.json'.length))
      .filter(isDiaryDate)
      .sort((a, b) => b.localeCompare(a))
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return []
    throw error
  }
}

/** 直近の棚。重なりを除くのと、日曜の直しに使う。 */
export async function recentShelves(user: UserName, count: number): Promise<NewsShelf[]> {
  const out: NewsShelf[] = []
  for (const date of (await listShelfDates(user)).slice(0, count)) {
    const shelf = await readShelf(user, date)
    if (shelf) out.push(shelf)
  }
  return out
}

/** 棚ごとの書き込みの列。サーバーは一つのプロセスなので、メモリーで足りる。 */
const shelfQueues = new Map<string, Promise<unknown>>()

/**
 * 棚を読んで直して書き戻す。同じ棚への書き込みは一つずつ通す。
 * 続けて二枚のカードに反応すると、二つとも同じ古い棚を読み、後から書いた方が先の分を消していた。
 * change が null を返したら書かない。返すのは書いた棚（書かなければ読んだ棚）。
 */
export async function updateShelf(
  user: UserName,
  date: string,
  change: (shelf: NewsShelf | null) => NewsShelf | null,
): Promise<NewsShelf | null> {
  const key = `${user}/${date}`
  const run = async () => {
    const current = await readShelf(user, date)
    const next = change(current)
    if (!next) return current
    await writeShelf(user, next)
    return next
  }
  const previous = shelfQueues.get(key) ?? Promise.resolve()
  const result = previous.catch(() => {}).then(run)
  shelfQueues.set(key, result)
  try {
    return await result
  } finally {
    if (shelfQueues.get(key) === result) shelfQueues.delete(key)
  }
}

/** 一枚のカードを書き換える。棚の書き込みの列に並ぶので、ほかの書き込みと重なっても片方を消さない。 */
export async function updateCard(
  user: UserName,
  date: string,
  cardId: string,
  change: (card: NewsCard) => void,
): Promise<NewsCard | null> {
  let updated: NewsCard | null = null
  await updateShelf(user, date, (shelf) => {
    const card = shelf?.cards.find((item) => item.id === cardId)
    if (!shelf || !card) return null
    change(card)
    updated = card
    return shelf
  })
  return updated
}

// --- 帳面の直しの記録 ---

function normalizeRevision(raw: unknown): NewsRevision | null {
  const row = record(raw)
  const kind = row.kind
  if (kind !== 'add' && kind !== 'update' && kind !== 'remove') return null
  const id = str(row.id)
  if (!id) return null
  const revision: NewsRevision = {
    id,
    at: str(row.at),
    kind,
    before: row.before ? normalizeInterest(row.before) : null,
    after: row.after ? normalizeInterest(row.after) : null,
    reason: str(row.reason),
  }
  if (str(row.revertedAt)) revision.revertedAt = str(row.revertedAt)
  return revision
}

/** 新しい順。戻した印の行は元の行に重ねて一件にする。 */
export async function readRevisions(user: UserName, limit = 50): Promise<NewsRevision[]> {
  let raw: string
  try {
    raw = await fs.readFile(revisionsFile(user), 'utf8')
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return []
    throw error
  }
  const rows: NewsRevision[] = []
  for (const line of raw.split('\n')) {
    if (!line.trim()) continue
    try {
      const revision = normalizeRevision(JSON.parse(line))
      if (revision) rows.push(revision)
    } catch {
      // 書きかけの行は飛ばす
    }
  }
  return latestRevisions(rows.reverse()).slice(0, limit)
}

/** 追記する。戻した印は同じ id の行を足して表す（後の行が勝つ）。 */
export async function appendRevisions(user: UserName, revisions: NewsRevision[]): Promise<void> {
  if (revisions.length === 0) return
  await fs.mkdir(newsDir(user), { recursive: true })
  await fs.appendFile(revisionsFile(user), revisions.map((r) => JSON.stringify(r)).join('\n') + '\n')
}

/** 同じ id が何度も出たら、最後の行を残す。 */
export function latestRevisions(revisions: NewsRevision[]): NewsRevision[] {
  const seen = new Set<string>()
  return revisions.filter((revision) => {
    if (seen.has(revision.id)) return false
    seen.add(revision.id)
    return true
  })
}
