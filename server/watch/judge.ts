import type { WatchItem } from '../../shared/types'
import { isHttpUrl } from '../goal/plan'
import { parseJsonObject } from '../news/pick'
import type { KnownItem } from '../store/watch'
import type { PageText } from './page'
import { MAX_ITEMS } from './prompt'

/** AI の返事を読んで、知らせるものを決める。I/O は持たない。 */

/** 一回に知らせる数の上限。多すぎると読まれない。 */
const MAX_HITS = 5

function clip(text: string, limit: number): string {
  return [...text.replace(/\s+/g, ' ').trim()].slice(0, limit).join('')
}

function record(raw: unknown): Record<string, unknown> {
  return raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {}
}

function yen(value: number): string {
  return `${value.toLocaleString('ja-JP')}円`
}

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

/** 知らせる一件。 */
export interface WatchHitItem extends WatchItem {
  /** 前に見たときの値段。初めて見たものは null。 */
  previousPrice: number | null
  /** AI が書いた、知らせる理由の一文。 */
  reason: string
}

export interface Judged {
  items: WatchItem[]
  hits: WatchHitItem[]
  /** 通知に出す一行。知らせるものが無ければ空。 */
  headline: string
}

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
export function parseJudge(raw: string, page: PageText, known: Record<string, KnownItem>): Judged {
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

  const hits: WatchHitItem[] = []
  for (const value of Array.isArray(doc.hits) ? doc.hits : []) {
    if (hits.length >= MAX_HITS) break
    const row = record(value)
    const at = indexOf.get(typeof row.n === 'number' ? row.n : Number(row.n))
    const item = at === undefined ? undefined : items[at]
    if (!item || hits.some((hit) => hit.key === item.key)) continue
    const before = known[item.key]
    const cheaper = before && item.price !== null && before.price !== null && item.price < before.price
    if (before && !cheaper) continue
    hits.push({ ...item, previousPrice: cheaper ? before.price : null, reason: clip(typeof row.reason === 'string' ? row.reason : '', 80) })
  }

  if (hits.length === 0) return { items, hits, headline: '' }
  const fallback = `${hits[0]!.title}${hits.length > 1 ? `ほか ${hits.length - 1} 件` : ''}`
  return { items, hits, headline: clip(typeof doc.headline === 'string' ? doc.headline : '', 80) || fallback }
}

/** 知らせを会話に積む形にする。 */
export function renderHits(judged: Judged, pageUrl: string): string {
  const rows = judged.hits.map((hit) => {
    const title = hit.url ? `[${hit.title}](${hit.url})` : hit.title
    const price = [hit.priceLabel, hit.previousPrice !== null ? `（前は ${yen(hit.previousPrice)}）` : ''].join('')
    return [`- ${title}${price ? ` ${price}` : ''}`, hit.reason ? `  ${hit.reason}` : ''].filter(Boolean).join('\n')
  })
  return [`**${judged.headline}**`, rows.join('\n'), `[見に行っとるページ](${pageUrl})`].join('\n\n')
}
