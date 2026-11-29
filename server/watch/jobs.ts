import fs from 'node:fs/promises'
import type { Watch, WatchHit, WatchHitItem } from '../../shared/types'
import { localTime } from '../../shared/date'
import { collectAgent, resolveModel, unfence } from '../agent'
import { limiter } from '../agent/queue'
import { parseJsonObject } from '../news/pick'
import { notifyUser } from '../push/notify'
import { watchDir, type UserName } from '../store/paths'
import { appendHit, readWatches, readWatchState, rememberItems, updateWatchState } from '../store/watch'
import { changesOf, type Change } from './diff'
import { judgePrompt, watchSystemPrompt } from './prompt'
import { readItems } from './sources'

/** CLI を待つ上限。 */
const AGENT_TIMEOUT_MS = 4 * 60 * 1000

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

/** CLI を回す。作業ディレクトリは watch/ にして、人格の AGENTS.md は親から読ませる。材料は全部渡すので Web は塞ぐ。 */
async function runWatchAgent(user: UserName, prompt: string): Promise<string> {
  const cwd = watchDir(user)
  await fs.mkdir(cwd, { recursive: true })
  const release = await limiter.acquireWhenFree(user)
  try {
    return unfence(
      await collectAgent(resolveModel(), {
        cwd,
        prompt,
        systemPrompt: watchSystemPrompt(user),
        signal: AbortSignal.timeout(AGENT_TIMEOUT_MS),
        noWeb: true,
      }),
    )
  } finally {
    release()
  }
}

/**
 * AI の返事から知らせる記録を作る。番号から引き直すので、名前・URL・値段は AI に書かせない。
 * 一つも選ばれなければ null。
 */
export function parseJudge(raw: string, changes: Change[], watch: Watch, now: Date): WatchHit | null {
  const doc = parseJsonObject(raw)
  const rows = Array.isArray(doc?.hits) ? doc.hits : []
  const used = new Set<number>()
  const items: WatchHitItem[] = []
  for (const value of rows) {
    if (items.length >= MAX_HITS) break
    const row = value && typeof value === 'object' ? (value as Record<string, unknown>) : {}
    const n = typeof row.n === 'number' ? row.n : Number(row.n)
    const change = changes[n - 1]
    if (!Number.isInteger(n) || !change || used.has(n)) continue
    used.add(n)
    const { item, previous } = change
    items.push({
      key: item.key,
      title: item.title,
      url: item.url,
      price: item.price,
      priceLabel: item.priceLabel,
      previousPrice: change.kind === 'cheaper' ? (previous?.price ?? null) : null,
      reason: clip(typeof row.reason === 'string' ? row.reason : '', 80),
      image: item.image,
    })
  }
  if (items.length === 0) return null
  const fallback = `${items[0]!.title}${items.length > 1 ? `ほか ${items.length - 1} 件` : ''}`
  const headline = clip(typeof doc?.headline === 'string' ? doc.headline : '', 80) || fallback
  return {
    id: crypto.randomUUID().slice(0, 8),
    watchId: watch.id,
    watchName: watch.name,
    at: now.toISOString(),
    headline,
    items,
  }
}

/**
 * 一件の見張りを見る。知らせたらその記録を返す。
 *
 * 読めなかったときと AI が失敗したときは、覚えを直さずに投げる。
 * 覚えを進めてしまうと、その回の値下がりを次の回にはもう「変わっていない」と見てしまう。
 */
export async function checkWatch(user: UserName, watch: Watch, now = new Date()): Promise<WatchHit | null> {
  const at = now.toISOString()
  const fail = async (message: string, error: unknown): Promise<never> => {
    await updateWatchState(user, watch.id, (state) => ({ ...state, checkedAt: at, error: message }))
    throw error
  }

  const items = await readItems(watch.url).catch((error: unknown) => fail(messageOf(error), error))
  const state = await readWatchState(user, watch.id)
  const first = Object.keys(state.known).length === 0
  const changes = changesOf(state.known, items)

  let hit: WatchHit | null = null
  if (changes.length > 0) {
    const raw = await runWatchAgent(user, judgePrompt({ watch, now: nowLabel(now), first, changes })).catch((error: unknown) =>
      fail('AI の判定がうまくいかんかった', error),
    )
    hit = parseJudge(raw, changes, watch, now)
  }

  // 見ている間に URL が直されたり、消されたりしていたら、古いページの覚えは残さない。
  const latest = (await readWatches(user)).find((row) => row.id === watch.id)
  if (!latest || latest.url !== watch.url) return null

  await updateWatchState(user, watch.id, (current) => ({
    checkedAt: at,
    error: null,
    items,
    known: rememberItems(current.known, items, now),
  }))
  console.log(`[watch] ${user} の「${watch.name}」: ${items.length} 件、変わり目 ${changes.length}、知らせる ${hit?.items.length ?? 0}`)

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

/** 見ている最中の見張り。見回りと「今すぐ見る」を重ねない。 */
const checking = new Set<string>()

function keyOf(user: UserName, id: string): string {
  return `${user}/${id}`
}

export function isChecking(user: UserName, id: string): boolean {
  return checking.has(keyOf(user, id))
}

/** 重ならないように見る。もう見ている最中なら何もせず false。 */
export async function runCheck(user: UserName, watch: Watch, now = new Date()): Promise<boolean> {
  const key = keyOf(user, watch.id)
  if (checking.has(key)) return false
  checking.add(key)
  try {
    await checkWatch(user, watch, now)
    return true
  } finally {
    checking.delete(key)
  }
}

/** 画面から頼まれた分。CLI を待つと数分かかり、前段の Cloudflare が先に切るので、裏で見る。 */
export function startCheck(user: UserName, watch: Watch): void {
  void runCheck(user, watch).catch((error) =>
    console.error(`[watch] ${user} の「${watch.name}」を見られませんでした（手で頼んだ分）`, error),
  )
}
