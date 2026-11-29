import type { WatchItem } from '../../../shared/types'
import { inline, textOf } from './text'

/** 素のページの本文として比べる長さ。長いページは頭だけ。 */
const MAX_TEXT = 8000

/**
 * どのサイトでも使える読み手。ページ全体を一件として、本文の変わり目を比べる。
 * 値段は持たない（どこが値段か分からんため）。何が大事かは AI が条件と照らして決める。
 */
export function parsePage(html: string, pageUrl: string): WatchItem[] {
  const title = inline(html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] ?? '') || new URL(pageUrl).hostname
  const body = html.match(/<body\b[^>]*>([\s\S]*)<\/body>/i)?.[1] ?? html
  const text = textOf(body).slice(0, MAX_TEXT)
  return [{ key: 'page', title, url: pageUrl, price: null, priceLabel: '', detail: text, image: null }]
}
