import type { WatchItem } from '../../../shared/types'
import { inline, yenOf } from './text'

/** じゃらんの宿の一覧（キーワード検索・地域・条件の絞り込み）。どれも宿一軒が同じ箱で並ぶ。 */
export function isJalan(url: string): boolean {
  try {
    return /(^|\.)jalan\.net$/.test(new URL(url).hostname)
  } catch {
    return false
  }
}

/** 一軒の箱から、最初に当たった () の中身を返す。 */
function first(block: string, pattern: RegExp): string {
  return block.match(pattern)?.[1] ?? ''
}

/** 宿の番号。箱の id、詳細への飛び先、詳細を開くスクリプトのどれかに入っとる。 */
function yadoNumber(block: string): string {
  return first(block, /id="yadNo(\d+)"/) || first(block, /\/yad(\d+)\//) || first(block, /openYadoSyosai\w*\('(\d+)'/)
}

function unique(values: string[]): string[] {
  return [...new Set(values.filter(Boolean))]
}

const MAX_PLANS = 3

/**
 * 一覧の HTML から宿を読む。値段は「最安料金」の欄。
 * 日付を入れた検索ならその日の値段、日付未定なら目安になる（どちらでも、同じ URL の中では比べられる）。
 */
export function parseJalan(html: string, pageUrl: string): WatchItem[] {
  const blocks = html.split(/<li\b[^>]*class="[^"]*\bp-yadoCassette\b/).slice(1)
  const items: WatchItem[] = []
  const seen = new Set<string>()
  for (const block of blocks) {
    const number = yadoNumber(block)
    const title = inline(first(block, /class="[^"]*p-searchResultItem__facilityName[^"]*"[^>]*>([\s\S]*?)<\/h2>/))
    if (!number || !title || seen.has(number)) continue
    seen.add(number)

    const priceHtml = first(block, /<dl class="p-searchResultItem__lowestPrice">([\s\S]*?)<\/dl>/)
    const priceValue = inline(first(block, /class="p-searchResultItem__lowestPriceValue">([\s\S]*?)<\/span>\s*(?:<span class="p-searchResultItem__lowestUnitPrice"|<\/dd>)/))
    const priceLabel = inline(priceHtml)
      .replace(/\s*\(目安\)\s*/, ' ')
      .replace(/最安料金\(税込\)\s*/, '')
      .trim()
    const area = inline(first(block, /class="p-searchResultItem__areaValues">([\s\S]*?)<\/dd>/))
    const rating = first(block, /summaryaverage-num">([\d.]+)</)
    const reviews = first(block, /__totalNumber">\s*(?:<span[^>]*><\/span>)?\s*([\d,]+件)/)
    const plans = unique(
      [...block.matchAll(/class="p-searchResultItem__planName[^"]*"[^>]*>([\s\S]*?)<\/a>/g)].map((match) =>
        inline(match[1]!.split(/<ul\b/)[0]!),
      ),
    ).slice(0, MAX_PLANS)
    const coupon = inline(first(block, /<p class="jlnpc-coupon-inner">([\s\S]*?)<a\b/))
    const image = first(block, /<img src="(https:\/\/[^"]+)"/) || null

    const detail = [
      area && `エリア: ${area}`,
      rating && `評価 ${rating}${reviews ? `（${reviews}）` : ''}`,
      coupon && `クーポン: ${coupon}`,
      plans.length > 0 && `プラン: ${plans.join(' / ')}`,
    ]
      .filter(Boolean)
      .join('\n')

    items.push({
      key: number,
      title,
      url: new URL(`/yad${number}/`, pageUrl).toString(),
      price: yenOf(priceValue || priceLabel),
      priceLabel,
      detail,
      image,
    })
  }
  return items
}
