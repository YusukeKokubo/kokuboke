import { stripSiteName } from './rss'

/** 元記事のページから取る OGP。選んだ数枚だけ引く。 */
export interface Ogp {
  title: string | null
  image: string | null
}

/** 一ページを待つ上限。遅い媒体で朝の棚づくりを止めない。 */
const FETCH_TIMEOUT_MS = 8 * 1000

/** 読むのは頭だけ。meta は head にあるので、重いページを最後まで読まない。 */
const HEAD_BYTES = 256 * 1024

export function decodeEntities(value: string): string {
  return value
    .replace(/&#x([0-9a-f]+);/gi, (_, hex: string) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec: string) => String.fromCodePoint(Number(dec)))
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
}

/** <meta property="og:image" content="..."> を読む。属性の順と引用符の種類は問わない。 */
function metaContent(html: string, keys: string[]): string | null {
  for (const tag of html.match(/<meta\b[^>]*>/gi) ?? []) {
    const attrs = new Map<string, string>()
    for (const match of tag.matchAll(/([a-z:-]+)\s*=\s*("([^"]*)"|'([^']*)')/gi)) {
      attrs.set(match[1]!.toLowerCase(), match[3] ?? match[4] ?? '')
    }
    const key = (attrs.get('property') ?? attrs.get('name') ?? '').toLowerCase()
    const content = attrs.get('content')
    if (keys.includes(key) && content?.trim()) return decodeEntities(content.trim())
  }
  return null
}

export function parseOgp(html: string, pageUrl: string): Ogp {
  const title = metaContent(html, ['og:title', 'twitter:title'])
  const raw = metaContent(html, ['og:image', 'og:image:url', 'og:image:secure_url', 'twitter:image'])
  let image: string | null = null
  if (raw) {
    try {
      const url = new URL(raw, pageUrl)
      // 画面に出すので http(s) だけ。https のページに http の画像は出ないので寄せる。
      if (url.protocol === 'http:') url.protocol = 'https:'
      if (url.protocol === 'https:') image = url.toString()
    } catch {
      image = null
    }
  }
  return { title: title ? title.replace(/\s+/g, ' ').trim() : null, image }
}

/**
 * Bing の見出しは長いと「 ...」で切られる。og:title の頭が同じなら、そちらで戻す。
 * 頭は NFKC で揃えて比べる（Yahoo は［］、Bing は [] で来る）。og:title の末尾のサイト名は落とす。
 */
export function restoreTitle(title: string, ogTitle: string | null, source: string): string {
  const match = title.match(/^(.*?)\s*(?:\.\.\.|…)$/)
  if (!match || !ogTitle) return title
  const head = match[1]!.normalize('NFKC')
  const og = ogTitle.normalize('NFKC')
  if (!head || !og.startsWith(head) || og.length <= head.length) return title
  // 「… | 自動車情報・ニュース - carview!」のように二段で付くことがあるので、媒体名のあとにもう一度見る。
  const restored = stripSiteName(stripSiteName(ogTitle, source), '')
  // 媒体名で切れなければ、区切りの後ろが短いときだけサイト名とみて落とす。
  const cut = restored === ogTitle ? ogTitle.match(/^(.*?)\s+[|｜:：\-–—]\s+[^|｜:：\-–—]{1,25}$/) : null
  const out = cut?.[1] ?? restored
  return [...out.normalize('NFKC')].length >= [...head].length ? out : title
}

/** 日本の媒体には Shift_JIS や EUC-JP のページがまだある。ヘッダか meta の charset を見る。 */
export function charsetOf(contentType: string | null, bytes: Buffer): string {
  const declared =
    contentType?.match(/charset=["']?([\w-]+)/i)?.[1] ??
    bytes.subarray(0, 4096).toString('latin1').match(/<meta[^>]+charset=["']?([\w-]+)/i)?.[1]
  if (!declared) return 'utf-8'
  try {
    return new TextDecoder(declared.toLowerCase()).encoding
  } catch {
    return 'utf-8'
  }
}

/** 引けなければ両方 null。棚は OGP 無しでも作る。 */
export async function fetchOgp(url: string): Promise<Ogp> {
  // Google ニュースの飛び先は元記事へ移らず、Google のページの OGP が返ってくる。
  if (/^https?:\/\/news\.google\.com\//.test(url)) return { title: null, image: null }
  try {
    const res = await fetch(url, {
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      headers: { 'user-agent': 'Mozilla/5.0 (compatible; kokuboke-news/1.0)', accept: 'text/html' },
      redirect: 'follow',
    })
    if (!res.ok || !res.body || !(res.headers.get('content-type') ?? '').includes('html')) return { title: null, image: null }
    const reader = res.body.getReader()
    const chunks: Uint8Array[] = []
    let size = 0
    while (size < HEAD_BYTES) {
      const { done, value } = await reader.read()
      if (done) break
      chunks.push(value)
      size += value.byteLength
    }
    void reader.cancel().catch(() => {})
    const bytes = Buffer.concat(chunks)
    const html = new TextDecoder(charsetOf(res.headers.get('content-type'), bytes)).decode(bytes)
    return parseOgp(html, res.url || url)
  } catch {
    return { title: null, image: null }
  }
}
