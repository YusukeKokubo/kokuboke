import { charsetOf } from '../news/ogp'

/** 一ページを待つ上限。じゃらんの一覧は 1MB を超えるので、少し長めに取る。 */
const FETCH_TIMEOUT_MS = 30 * 1000

/** 読む上限。これより大きいページは頭だけで比べる。 */
const MAX_BYTES = 4 * 1024 * 1024

/**
 * 素直に名乗って取りに行く。ブラウザのふりはしない。
 * じゃらんはこの名乗りでも一覧を返す（2026-11-29 に確かめた）。
 */
const USER_AGENT = 'Mozilla/5.0 (compatible; kokuboke-watch/1.0)'

export interface FetchedPage {
  url: string
  html: string
}

/** ページを取って文字にする。Shift_JIS のページ（じゃらん）はヘッダか meta の charset で読む。 */
export async function fetchPage(url: string): Promise<FetchedPage> {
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
