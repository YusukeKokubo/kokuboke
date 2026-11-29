import type { WatchItem } from '../../../shared/types'
import { fetchPage } from '../fetch'
import { isJalan, parseJalan } from './jalan'
import { parsePage } from './page'

/**
 * 読み手。URL を見て選ぶ。サイトに合わせた読み手は、一覧から一件ずつ（宿・商品など）と値段を取り出す。
 * どれにも当たらなければ素のページとして本文で比べる。足すときはここに並べる。
 */
export interface Source {
  name: string
  matches(url: string): boolean
  parse(html: string, pageUrl: string): WatchItem[]
  /** 一件も読めんかったときの言い分。作りが変わったか、検索が空かを本人に知らせる。 */
  emptyMessage?: string
}

const SOURCES: Source[] = [
  {
    name: 'じゃらん',
    matches: isJalan,
    parse: parseJalan,
    emptyMessage: '宿が一件も読めんかった。検索の結果が空か、ページの作りが変わったかも',
  },
]

const PAGE: Source = { name: 'ページ', matches: () => true, parse: parsePage }

export function sourceOf(url: string): Source {
  return SOURCES.find((source) => source.matches(url)) ?? PAGE
}

/** 取ってきて読む。一件も読めなければ投げる（空の結果で覚えを上書きしない）。 */
export async function readItems(url: string): Promise<WatchItem[]> {
  const source = sourceOf(url)
  const page = await fetchPage(url)
  const items = source.parse(page.html, page.url)
  if (items.length === 0) throw new Error(source.emptyMessage ?? 'ページから何も読めんかった')
  return items
}
