import { charsetOf, decodeEntities } from '../news/ogp'

/** 一ページを待つ上限。宿の一覧のように 1MB を超えるページもあるので、長めに取る。 */
const FETCH_TIMEOUT_MS = 30 * 1000

/** 読む上限。これより大きいページは頭だけを見る。 */
const MAX_BYTES = 4 * 1024 * 1024

/** AI に渡す本文の長さ。長いページは頭だけ（一覧の上のほうが大事なことが多い）。 */
export const MAX_TEXT = 40000

/** ブラウザのふりはせず、素直に名乗って取りに行く。 */
const USER_AGENT = 'Mozilla/5.0 (compatible; kokuboke-watch/1.0)'

export interface PageText {
  /** 取りに行って最後に着いた URL。 */
  url: string
  title: string
  /** 読める文字だけにした本文。リンクは「文字 [L12]」の札で残す。 */
  text: string
  /**
   * 札から URL。AI には札だけを見せて札で返させ、URL はここから引く。
   * 長い URL で本文を食わず、ページに無い URL を AI が書くこともない。
   */
  links: Map<string, string>
  truncated: boolean
}

/** ページを取って文字にする。Shift_JIS や EUC-JP のページは、ヘッダか meta の charset で読む。 */
export async function fetchHtml(url: string): Promise<{ url: string; html: string }> {
  const res = await fetch(url, {
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    headers: { 'user-agent': USER_AGENT, accept: 'text/html,application/xhtml+xml', 'accept-language': 'ja' },
    redirect: 'follow',
  })
  if (!res.ok) throw new Error(`ページが ${res.status} を返した`)
  if (!res.body) throw new Error('ページが空だった')
  const reader = res.body.getReader()
  const chunks: Uint8Array[] = []
  let size = 0
  while (size < MAX_BYTES) {
    const { done, value } = await reader.read()
    if (done) break
    chunks.push(value)
    size += value.byteLength
  }
  void reader.cancel().catch(() => {})
  const bytes = Buffer.concat(chunks)
  return { url: res.url || url, html: new TextDecoder(charsetOf(res.headers.get('content-type'), bytes)).decode(bytes) }
}

/** タグを落として、読める文字だけにする。ブロックの区切りは改行に寄せる。 */
export function textOf(html: string): string {
  const body = html
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|tr|h[1-6]|dt|dd|section|article|header|footer|table|ul|ol)>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
  // 空白の文字参照は decodeEntities が知らないので先に空白にする。
  return decodeEntities(body.replace(/&(nbsp|ensp|emsp|thinsp);/gi, ' '))
    .replace(/\u00a0/g, ' ')
    .split('\n')
    .map((line) => line.replace(/\s+/g, ' ').trim())
    .filter(Boolean)
    .join('\n')
}

function absolute(href: string, base: string): string | null {
  try {
    const url = new URL(decodeEntities(href.trim()), base)
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return null
    url.hash = ''
    return url.toString()
  } catch {
    return null
  }
}

/** フォームを落としても、これだけの本文が残るなら落とす。ページ全体をフォームで包むサイトもあるため。 */
const MIN_TEXT_WITHOUT_FORMS = 1000

function bodyText(body: string, pageUrl: string, links: Map<string, string>): string {
  const byUrl = new Map<string, string>()
  const marked = body.replace(
    /<a\b[^>]*?\bhref\s*=\s*("([^"]*)"|'([^']*)')[^>]*>([\s\S]*?)<\/a>/gi,
    (_, _quoted, double: string | undefined, single: string | undefined, inner: string) => {
      const url = absolute(double ?? single ?? '', pageUrl)
      // 文字の無いリンク（写真だけ）と、二度目に出てきた同じ飛び先には札を付けない。
      if (!textOf(inner) || !url || byUrl.has(url)) return ` ${inner} `
      const ref = `L${links.size + 1}`
      links.set(ref, url)
      byUrl.set(url, ref)
      return ` ${inner} [${ref}] `
    },
  )
  return textOf(marked)
}

/**
 * HTML を AI に渡す本文にする。script や style、検索のフォームは落とし、リンクは文字の後ろに札で残す。
 * 同じ飛び先は最初の一回だけ札を付ける（一覧では写真と名前の両方が同じ詳細へ飛ぶことが多い）。
 */
export function pageText(html: string, pageUrl: string): PageText {
  const title = textOf(html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] ?? '').replace(/\n/g, ' ') || new URL(pageUrl).hostname
  const body = (html.match(/<body\b[^>]*>([\s\S]*)<\/body>/i)?.[1] ?? html)
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<(script|style|noscript|svg|template|iframe|select)\b[\s\S]*?<\/\1>/gi, ' ')

  let links = new Map<string, string>()
  let text = bodyText(body.replace(/<form\b[\s\S]*?<\/form>/gi, ' '), pageUrl, links)
  if (text.length < MIN_TEXT_WITHOUT_FORMS) {
    links = new Map()
    text = bodyText(body, pageUrl, links)
  }
  text = dropRepeats(text)
  return { url: pageUrl, title, text: text.slice(0, MAX_TEXT), links, truncated: text.length > MAX_TEXT }
}

/** これより長い行は、二度目からは決まり文句として落とす。 */
const LONG_LINE = 20
/** 数字を含まない短い行は、これだけ出てきたら二度目から落とす。 */
const FREQUENT_LINE = 10

/**
 * 一覧では、注意書きや説明が一件ごとに同じ文で繰り返される。二度目からは落として、本文の上限を一覧の中身に使う。
 * 数字を含む短い行（値段や件数）は、同じでもそれぞれの品のものなので残す。
 */
export function dropRepeats(text: string): string {
  const lines = text.split('\n')
  const counts = new Map<string, number>()
  for (const line of lines) counts.set(line, (counts.get(line) ?? 0) + 1)
  const seen = new Set<string>()
  return lines
    .filter((line) => {
      if (!seen.has(line)) {
        seen.add(line)
        return true
      }
      if ([...line].length >= LONG_LINE) return false
      return /\d/.test(line) || (counts.get(line) ?? 0) < FREQUENT_LINE
    })
    .join('\n')
}

/** 取ってきて本文にする。読める文字がほとんど無ければ投げる（スクリプトで描くページやログインの壁）。 */
export async function readPage(url: string): Promise<PageText> {
  const page = await fetchHtml(url)
  const read = pageText(page.html, page.url)
  if (read.text.length < 200) throw new Error('ページから読める文字がほとんど無かった（スクリプトで描くページかも）')
  return read
}
