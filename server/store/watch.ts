import fs from 'node:fs/promises'
import path from 'node:path'
import { WATCH_EVERY_HOURS, type Watch, type WatchHit, type WatchItem } from '../../shared/types'
import { BadRequestError, NotFoundError } from '../errors'
import { watchDir, type UserName } from './paths'

/** 一人が持てる見張りの数。見回りの回数と、相手のサイトへの負担を抑える。 */
export const MAX_WATCHES = 10

/** 知らせた記録を画面に返す件数。 */
export const HITS_SHOWN = 50

/** これだけの日数ページに出てこなかったものは忘れる。戻ってきたら「新しく載った」になる。 */
const FORGET_DAYS = 30

/** 前に見たものの覚え。値下がりと、初めて見たものを見分けるのに使う。 */
export interface KnownItem {
  title: string
  price: number | null
  detail: string
  seenAt: string
}

/** 一件の見張りの、最後に見た様子。 */
export interface WatchState {
  checkedAt: string | null
  error: string | null
  /** 最後に読めたときにページに載っとったもの。 */
  items: WatchItem[]
  /** 鍵ごとの覚え。 */
  known: Record<string, KnownItem>
}

const EMPTY_STATE: WatchState = { checkedAt: null, error: null, items: [], known: {} }

function watchesFile(user: UserName): string {
  return path.join(watchDir(user), 'watches.json')
}

function stateFile(user: UserName, id: string): string {
  return path.join(watchDir(user), 'state', `${id}.json`)
}

function hitsFile(user: UserName): string {
  return path.join(watchDir(user), 'hits.jsonl')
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

/** 書き込みの列。同じファイルへの読んで直して書くを一つずつ通す。サーバーは一つのプロセスなのでメモリーで足りる。 */
const queues = new Map<string, Promise<unknown>>()

async function serialize<T>(key: string, run: () => Promise<T>): Promise<T> {
  const previous = queues.get(key) ?? Promise.resolve()
  const result = previous.catch(() => {}).then(run)
  queues.set(key, result)
  try {
    return await result
  } finally {
    if (queues.get(key) === result) queues.delete(key)
  }
}

// --- 見張りの一覧 ---

function isHttpUrl(value: string): boolean {
  try {
    const url = new URL(value)
    return url.protocol === 'https:' || url.protocol === 'http:'
  } catch {
    return false
  }
}

function isEvery(value: unknown): value is number {
  return typeof value === 'number' && (WATCH_EVERY_HOURS as readonly number[]).includes(value)
}

function normalizeWatch(raw: unknown): Watch | null {
  const row = record(raw)
  const id = str(row.id)
  const url = str(row.url)
  if (!id || !isHttpUrl(url)) return null
  return {
    id,
    name: str(row.name).slice(0, 40) || new URL(url).hostname,
    url,
    condition: str(row.condition).slice(0, 400),
    everyHours: isEvery(row.everyHours) ? row.everyHours : 12,
    enabled: row.enabled !== false,
    createdAt: str(row.createdAt) || new Date().toISOString(),
  }
}

export async function readWatches(user: UserName): Promise<Watch[]> {
  const raw = record(await readJsonFile(watchesFile(user)))
  const rows = Array.isArray(raw.watches) ? raw.watches : []
  return rows.map(normalizeWatch).filter((watch): watch is Watch => watch !== null)
}

async function writeWatches(user: UserName, watches: Watch[]): Promise<void> {
  await writeJsonFile(watchesFile(user), { watches })
}

export async function readWatch(user: UserName, id: string): Promise<Watch> {
  const watch = (await readWatches(user)).find((row) => row.id === id)
  if (!watch) throw new NotFoundError('その見張りは見つからないよ')
  return watch
}

/** 画面から来た値。直さずに弾く。id と作った時刻はサーバーが持つ。 */
export function assertWatchInput(raw: unknown): Pick<Watch, 'name' | 'url' | 'condition' | 'everyHours' | 'enabled'> {
  const row = record(raw)
  const name = str(row.name)
  const url = str(row.url)
  const condition = str(row.condition)
  if (!name || [...name].length > 40) throw new BadRequestError('名前は 1〜40 字で付けてね')
  if (!isHttpUrl(url)) throw new BadRequestError('URL は http か https で始まるものにしてね')
  if (!condition || [...condition].length > 400) throw new BadRequestError('知らせてほしいことは 1〜400 字で書いてね')
  if (!isEvery(row.everyHours)) throw new BadRequestError(`見る間隔は ${WATCH_EVERY_HOURS.join(' / ')} 時間から選んでね`)
  if (typeof row.enabled !== 'boolean') throw new BadRequestError('見張りの形が不正です')
  return { name, url, condition, everyHours: row.everyHours, enabled: row.enabled }
}

export async function addWatch(user: UserName, input: ReturnType<typeof assertWatchInput>): Promise<Watch> {
  return serialize(watchesFile(user), async () => {
    const watches = await readWatches(user)
    if (watches.length >= MAX_WATCHES) throw new BadRequestError(`見張りは ${MAX_WATCHES} 件までだよ`)
    const watch: Watch = { id: crypto.randomUUID().slice(0, 8), ...input, createdAt: new Date().toISOString() }
    await writeWatches(user, [...watches, watch])
    return watch
  })
}

/**
 * 直す。URL を変えたら、前のページの覚えは別のものなので消す
 * （残すと、違う検索の宿がまとめて「値下がり」に見える）。
 */
export async function updateWatch(user: UserName, id: string, input: ReturnType<typeof assertWatchInput>): Promise<Watch> {
  return serialize(watchesFile(user), async () => {
    const watches = await readWatches(user)
    const current = watches.find((row) => row.id === id)
    if (!current) throw new NotFoundError('その見張りは見つからないよ')
    const next: Watch = { ...current, ...input }
    await writeWatches(
      user,
      watches.map((row) => (row.id === id ? next : row)),
    )
    if (next.url !== current.url) await fs.rm(stateFile(user, id), { force: true })
    return next
  })
}

/** 消す。知らせた記録は残す（何を知らせたかは後から見たい）。 */
export async function removeWatch(user: UserName, id: string): Promise<void> {
  await serialize(watchesFile(user), async () => {
    const watches = await readWatches(user)
    if (!watches.some((row) => row.id === id)) throw new NotFoundError('その見張りは見つからないよ')
    await writeWatches(
      user,
      watches.filter((row) => row.id !== id),
    )
    await fs.rm(stateFile(user, id), { force: true })
  })
}

// --- 最後に見た様子 ---

function normalizeItem(raw: unknown): WatchItem | null {
  const row = record(raw)
  const key = str(row.key)
  if (!key) return null
  return {
    key,
    title: str(row.title),
    url: str(row.url) || null,
    price: typeof row.price === 'number' ? row.price : null,
    priceLabel: str(row.priceLabel),
    detail: typeof row.detail === 'string' ? row.detail : '',
    image: str(row.image) || null,
  }
}

function normalizeKnown(raw: unknown): Record<string, KnownItem> {
  const out: Record<string, KnownItem> = {}
  for (const [key, value] of Object.entries(record(raw))) {
    const row = record(value)
    const seenAt = str(row.seenAt)
    if (!seenAt) continue
    out[key] = {
      title: str(row.title),
      price: typeof row.price === 'number' ? row.price : null,
      detail: typeof row.detail === 'string' ? row.detail : '',
      seenAt,
    }
  }
  return out
}

export async function readWatchState(user: UserName, id: string): Promise<WatchState> {
  const raw = await readJsonFile(stateFile(user, id))
  if (!raw) return { ...EMPTY_STATE, known: {} }
  const row = record(raw)
  return {
    checkedAt: str(row.checkedAt) || null,
    error: str(row.error) || null,
    items: (Array.isArray(row.items) ? row.items : []).map(normalizeItem).filter((item): item is WatchItem => item !== null),
    known: normalizeKnown(row.known),
  }
}

/** 読んで直して書き戻す。見回りと「今すぐ見る」が重なっても片方を消さない。 */
export async function updateWatchState(
  user: UserName,
  id: string,
  change: (state: WatchState) => WatchState,
): Promise<WatchState> {
  return serialize(stateFile(user, id), async () => {
    const next = change(await readWatchState(user, id))
    await writeJsonFile(stateFile(user, id), next)
    return next
  })
}

/** 今回見たものを覚えに足し、長く見ていないものを忘れる。 */
export function rememberItems(known: Record<string, KnownItem>, items: WatchItem[], now: Date): Record<string, KnownItem> {
  const at = now.toISOString()
  const limit = now.getTime() - FORGET_DAYS * 24 * 60 * 60 * 1000
  const out: Record<string, KnownItem> = {}
  for (const [key, value] of Object.entries(known)) {
    if (new Date(value.seenAt).getTime() >= limit) out[key] = value
  }
  for (const item of items) {
    out[item.key] = { title: item.title, price: item.price, detail: item.detail, seenAt: at }
  }
  return out
}

// --- 知らせた記録 ---

export async function appendHit(user: UserName, hit: WatchHit): Promise<void> {
  const file = hitsFile(user)
  await serialize(file, async () => {
    await fs.mkdir(path.dirname(file), { recursive: true })
    await fs.appendFile(file, JSON.stringify(hit) + '\n')
  })
}

/** 新しい順に返す。壊れた行は飛ばす。 */
export async function readHits(user: UserName, limit = HITS_SHOWN): Promise<WatchHit[]> {
  let text: string
  try {
    text = await fs.readFile(hitsFile(user), 'utf8')
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return []
    throw error
  }
  const out: WatchHit[] = []
  for (const line of text.split('\n').reverse()) {
    if (!line.trim()) continue
    try {
      const row = record(JSON.parse(line))
      if (typeof row.id === 'string' && Array.isArray(row.items)) out.push(row as unknown as WatchHit)
    } catch {
      continue
    }
    if (out.length >= limit) break
  }
  return out
}
