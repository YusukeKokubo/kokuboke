import fs from 'node:fs/promises'
import path from 'node:path'
import type { WatchItem } from '../../shared/types'
import { isHttpUrl } from '../goal/plan'
import { serialize } from '../lib/serialize'
import { topicDir, type UserName } from './paths'
import { locate } from './topic'

/** これだけの日数見かけなかったものは忘れる。戻ってきたら「初めて見た」になる。 */
const FORGET_DAYS = 30

/** 前に見たものの覚え。値下がりと、初めて見たものを見分けるのに使う。 */
export interface KnownItem {
  title: string
  price: number | null
  seenAt: string
}

/**
 * 見張りの覚え。会話のフォルダの watch.json に置く。設定と最後に見た時刻は goal.json の側。
 * 会話を消すと一緒に消える。
 */
export interface WatchMemory {
  /** 最後に AI に読ませたページの本文の指紋。同じなら次は AI を起こさない。 */
  textHash: string | null
  /** 最後に拾い出したもの。普段の会話に添える。 */
  items: WatchItem[]
  /** 鍵ごとの覚え。 */
  known: Record<string, KnownItem>
}

function emptyMemory(): WatchMemory {
  return { textHash: null, items: [], known: {} }
}

async function memoryFile(user: UserName, slug: string): Promise<string> {
  return path.join(topicDir(user, await locate(user, slug)), 'watch.json')
}

function record(raw: unknown): Record<string, unknown> {
  return raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {}
}

function str(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

function normalizeItem(raw: unknown): WatchItem | null {
  const row = record(raw)
  const key = str(row.key)
  if (!key) return null
  const url = str(row.url)
  return {
    key,
    title: str(row.title),
    url: isHttpUrl(url) ? url : null,
    price: typeof row.price === 'number' ? row.price : null,
    priceLabel: str(row.priceLabel),
  }
}

function normalizeKnown(raw: unknown): Record<string, KnownItem> {
  const out: Record<string, KnownItem> = {}
  for (const [key, value] of Object.entries(record(raw))) {
    const row = record(value)
    const seenAt = str(row.seenAt)
    if (!seenAt) continue
    out[key] = { title: str(row.title), price: typeof row.price === 'number' ? row.price : null, seenAt }
  }
  return out
}

async function readFrom(file: string): Promise<WatchMemory> {
  let raw: unknown
  try {
    raw = JSON.parse(await fs.readFile(file, 'utf8'))
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code
    if (code === 'ENOENT' || error instanceof SyntaxError) return emptyMemory()
    throw error
  }
  const row = record(raw)
  return {
    textHash: str(row.textHash) || null,
    items: (Array.isArray(row.items) ? row.items : []).map(normalizeItem).filter((item): item is WatchItem => item !== null),
    known: normalizeKnown(row.known),
  }
}

export async function readWatchMemory(user: UserName, slug: string): Promise<WatchMemory> {
  return readFrom(await memoryFile(user, slug))
}

/** 読んで直して書き戻す。名前を変えるとフォルダが変わるので、書く直前に探す。 */
export async function updateWatchMemory(user: UserName, slug: string, change: (memory: WatchMemory) => WatchMemory): Promise<void> {
  await serialize(`watch:${user}:${slug}`, async () => {
    const file = await memoryFile(user, slug)
    await fs.writeFile(file, JSON.stringify(change(await readFrom(file)), null, 2) + '\n')
  })
}

/** 覚えを消す。見に行くページが変わったとき。 */
export async function clearWatchMemory(user: UserName, slug: string): Promise<void> {
  await serialize(`watch:${user}:${slug}`, async () => fs.rm(await memoryFile(user, slug), { force: true }))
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
    out[item.key] = { title: item.title, price: item.price, seenAt: at }
  }
  return out
}
