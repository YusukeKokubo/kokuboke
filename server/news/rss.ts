import { XMLParser } from 'fast-xml-parser'

/** RSS の一件を、形の違いを均したもの。 */
export interface FeedItem {
  title: string
  url: string
  source: string
  publishedAt: string | null
  excerpt: string | null
  /** RSS に付いてくる画像（Bing の News:Image、enclosure、media:thumbnail）。棚では OGP の画像が取れなければこれを使う。 */
  image: string | null
}

/** 抜粋の長さ。AI に渡す候補が多いので短く切る。 */
const EXCERPT_CHARS = 140

/** 一つの RSS を待つ上限。遅い相手で朝の棚づくりを止めない。 */
const FETCH_TIMEOUT_MS = 10 * 1000

const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '@',
  // はてブの RSS は本文を数値の文字参照（&#x30AC; など）で書いてくる。
  htmlEntities: true,
  textNodeName: '#text',
  // 一件しか無い RSS でも配列で受ける。
  isArray: (name) => name === 'item' || name === 'entry' || name === 'link',
})

function text(value: unknown): string {
  if (typeof value === 'string') return value
  if (typeof value === 'number') return String(value)
  if (value && typeof value === 'object' && '#text' in value) return text((value as Record<string, unknown>)['#text'])
  return ''
}

/** 抜粋に入ってくるタグと連続する空白を落とす。 */
function plain(value: string): string {
  return value
    .replace(/<[^>]*>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

function excerptOf(value: string, title: string): string | null {
  const body = stripGallery(plain(value))
  // Google News の description は見出しの繰り返しで、抜粋にならない。
  if (!body || body.startsWith(title) || title.startsWith(body)) return null
  const chars = [...body]
  return chars.length > EXCERPT_CHARS ? `${chars.slice(0, EXCERPT_CHARS).join('')}…` : body
}

function dateOf(value: string): string | null {
  if (!value) return null
  const at = new Date(value)
  return Number.isNaN(at.getTime()) ? null : at.toISOString()
}

/** Atom の link は複数あり、alternate（無指定も含む）が記事。 */
function atomLink(links: unknown): string {
  if (!Array.isArray(links)) return ''
  const rows = links.filter((link): link is Record<string, unknown> => !!link && typeof link === 'object')
  const alternate = rows.find((link) => !link['@rel'] || link['@rel'] === 'alternate') ?? rows[0]
  return typeof alternate?.['@href'] === 'string' ? alternate['@href'] : ''
}

function rssLink(links: unknown): string {
  if (!Array.isArray(links)) return text(links)
  return text(links[0])
}

/**
 * Bing ニュースの link は Bing を経由する飛び先で、元記事の URL は url= に入っている。
 * そこから元記事を取り出す。Bing 以外はそのまま返す。
 */
export function unwrapLink(link: string): string {
  try {
    const url = new URL(link)
    if (!url.hostname.endsWith('bing.com') || !url.pathname.includes('apiclick')) return link
    const target = url.searchParams.get('url')
    return target && /^https?:\/\//.test(target) ? target : link
  } catch {
    return link
  }
}

function attr(value: unknown, name: string): string {
  return value && typeof value === 'object' && typeof (value as Record<string, unknown>)[name] === 'string'
    ? ((value as Record<string, unknown>)[name] as string)
    : ''
}

/** 一件に付いてくる画像。Bing は News:Image、ほかは enclosure か media の画像。 */
function itemImage(item: Record<string, unknown>): string | null {
  const enclosure = item.enclosure
  const candidates = [
    text(item['News:Image']),
    attr(item['media:thumbnail'], '@url'),
    attr(item['media:content'], '@medium') === 'image' || /^image\//.test(attr(item['media:content'], '@type'))
      ? attr(item['media:content'], '@url')
      : '',
    /^image\//.test(attr(enclosure, '@type')) ? attr(enclosure, '@url') : '',
  ]
  const found = candidates.map((value) => value.trim()).find((value) => /^https?:\/\//.test(value))
  return found ?? null
}

function fold(value: string): string {
  return value.normalize('NFKC').toLowerCase().replace(/\s+/g, '')
}

/**
 * 見出しの末尾に付いてくるサイト名を落とす。媒体名は source にあるので要らない。
 * Google News は「 - 媒体名」、Bing はページの題のまま「 | 【モトメガネ】バイク・オートバイ|…」が来る。
 * 見出しの中の「 - 」「 | 」は残すため、区切りから後ろに媒体名が入っているときだけ切る。
 */
export function stripSiteName(title: string, source: string): string {
  const key = fold(source)
  // 後ろの区切りから見る。「A - B - 媒体」の「 - B」は見出しの内。
  const matches = key ? [...title.matchAll(/\s+[-|｜–—]\s+/g)].reverse() : []
  for (const match of matches) {
    const head = title.slice(0, match.index).trim()
    if (head && fold(title.slice(match.index)).includes(key)) return head
  }
  // 媒体名と合わなくても、「｜」か「 | 」の後ろが短ければサイト名か筆者名とみる（「…構想｜Infoseekニュース」
  // 「…かもしれない。｜筆者名」）。「 - 」は見出しの内でもよく使うので、ここでは切らない。
  const tail = title.match(/^(.{10,}?)\s*(?:\s\|\s|｜)\s*([^|｜]{1,25})$/u)
  return tail ? tail[1]!.trim() : title
}

/** 写真ページの見出しは頭に「画像19 / 43＞」「＜画像8 / 11＞」が付いてくる。記事の見出しではないので落とす。 */
function stripGallery(title: string): string {
  return title.replace(/^[＜<]?\s*画像\s*\d+\s*[/／]\s*\d+\s*[＞>]\s*/, '')
}

/**
 * RSS 2.0・RSS 1.0（RDF）・Atom を読む。どれでもなければ空。
 * 媒体名は一件ごとの source か News:Source（Bing）、無ければ RSS 自体の題を使う。
 */
export function parseFeed(xml: string): FeedItem[] {
  let doc: Record<string, unknown>
  try {
    doc = parser.parse(xml) as Record<string, unknown>
  } catch {
    return []
  }

  const rss = doc.rss as Record<string, unknown> | undefined
  const rdf = doc['rdf:RDF'] as Record<string, unknown> | undefined
  const feed = doc.feed as Record<string, unknown> | undefined

  const out: FeedItem[] = []

  if (rss || rdf) {
    const channel = (rss?.channel ?? rdf?.channel) as Record<string, unknown> | undefined
    const channelTitle = text(channel?.title).trim()
    // RSS 2.0 は channel の中、RSS 1.0 は channel と並んで item が来る。
    const items = (rss ? channel?.item : rdf?.item) as Record<string, unknown>[] | undefined
    for (const item of items ?? []) {
      const source = text(item.source).trim() || text(item['News:Source']).trim() || channelTitle
      const title = stripGallery(stripSiteName(plain(text(item.title)), source))
      const url = unwrapLink(rssLink(item.link).trim())
      if (!title || !url) continue
      out.push({
        title,
        url,
        source,
        publishedAt: dateOf(text(item.pubDate) || text(item['dc:date'])),
        excerpt: excerptOf(text(item.description), title),
        image: itemImage(item),
      })
    }
    return out
  }

  if (feed) {
    const feedTitle = text(feed.title).trim()
    for (const entry of (feed.entry as Record<string, unknown>[] | undefined) ?? []) {
      const title = plain(text(entry.title))
      const url = atomLink(entry.link).trim()
      if (!title || !url) continue
      out.push({
        title,
        url,
        source: feedTitle,
        publishedAt: dateOf(text(entry.published) || text(entry.updated)),
        excerpt: excerptOf(text(entry.summary) || text(entry.content), title),
        image: null,
      })
    }
  }

  return out
}

/**
 * Bing ニュースの検索の RSS。interval="7" で一日以内に絞る。
 * Google ニュースの検索は捨てた。link が Google を経由する飛び先で、元記事の URL がサーバーから取れない。
 */
export function bingNewsUrl(query: string): string {
  const q = encodeURIComponent(query)
  const qft = encodeURIComponent('interval="7"')
  return `https://www.bing.com/news/search?q=${q}&format=rss&setlang=ja&cc=JP&qft=${qft}`
}

/** 引けなければ空を返す。一つ落ちても棚は作る。 */
export async function fetchFeed(url: string): Promise<FeedItem[]> {
  try {
    const res = await fetch(url, {
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      headers: { 'user-agent': 'kokuboke-news/1.0' },
    })
    if (!res.ok) {
      console.warn(`[news] RSS が ${res.status} を返した: ${url}`)
      return []
    }
    return parseFeed(await res.text())
  } catch (error) {
    console.warn(`[news] RSS を引けなかった: ${url}`, error instanceof Error ? error.message : error)
    return []
  }
}
