import { decodeEntities } from '../../news/ogp'

/** タグを落として、読める文字だけにする。ブロックの区切りは改行に寄せる。 */
export function textOf(html: string): string {
  const body = html
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<(script|style|noscript|svg|template|iframe)\b[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|tr|h[1-6]|dt|dd|section|article|header|footer|table|ul|ol)>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
  // &nbsp; は decodeEntities が知らないので先に空白にする。
  return decodeEntities(body.replace(/&nbsp;/gi, ' '))
    .replace(/\u00a0/g, ' ')
    .split('\n')
    .map((line) => line.replace(/\s+/g, ' ').trim())
    .filter(Boolean)
    .join('\n')
}

/** 一行に寄せる。 */
export function inline(html: string): string {
  return textOf(html).replace(/\n/g, ' ').trim()
}

/** 「45,320円」から 45320。読めなければ null。 */
export function yenOf(text: string): number | null {
  const match = text.match(/([\d,]+)\s*円/)
  if (!match) return null
  const value = Number(match[1]!.replace(/,/g, ''))
  return Number.isFinite(value) && value > 0 ? value : null
}
