import assert from 'node:assert/strict'
import { test } from 'node:test'
import { parseFeed } from './rss'

test('Google News: 見出し末尾の媒体名を落とし、見出しの繰り返しは抜粋にしない', () => {
  const xml = `<?xml version="1.0"?><rss version="2.0"><channel><title>"x" - Google ニュース</title>
    <item><title>新型が出た - A - 媒体</title><link>https://news.google.com/rss/articles/abc</link>
    <pubDate>Sat, 28 Nov 2026 21:00:00 GMT</pubDate>
    <description>&lt;a href="x"&gt;新型が出た - A&lt;/a&gt;&amp;nbsp;&lt;font&gt;媒体&lt;/font&gt;</description>
    <source url="https://example.com">媒体</source></item></channel></rss>`
  const [item] = parseFeed(xml)
  assert.equal(item?.title, '新型が出た - A')
  assert.equal(item?.source, '媒体')
  assert.equal(item?.url, 'https://news.google.com/rss/articles/abc')
  assert.equal(item?.publishedAt, '2026-11-28T21:00:00.000Z')
  assert.equal(item?.excerpt, null)
})

test('RSS 1.0: channel と並んだ item を読み、文字参照をほどく', () => {
  const xml = `<?xml version="1.0"?><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"
    xmlns="http://purl.org/rss/1.0/" xmlns:dc="http://purl.org/dc/elements/1.1/">
    <channel><title>はてブ</title></channel>
    <item><title>記事</title><link>https://example.com/a</link>
    <description>&#x672C;&#x6587;</description><dc:date>2026-11-28T14:00:11Z</dc:date></item>
    </rdf:RDF>`
  const items = parseFeed(xml)
  assert.equal(items.length, 1)
  assert.equal(items[0]?.source, 'はてブ')
  assert.equal(items[0]?.excerpt, '本文')
  assert.equal(items[0]?.publishedAt, '2026-11-28T14:00:11.000Z')
})

test('Atom: alternate の link を記事にする', () => {
  const xml = `<?xml version="1.0"?><feed xmlns="http://www.w3.org/2005/Atom"><title>Publickey</title>
    <entry><title>見出し</title>
    <link rel="replies" href="https://example.com/c"/><link rel="alternate" href="https://example.com/b"/>
    <published>2026-11-26T15:50:16Z</published><summary>抜粋の文</summary></entry></feed>`
  const [item] = parseFeed(xml)
  assert.equal(item?.url, 'https://example.com/b')
  assert.equal(item?.source, 'Publickey')
  assert.equal(item?.excerpt, '抜粋の文')
})

test('読めないものは空', () => {
  assert.deepEqual(parseFeed('<html><body>not a feed</body></html>'), [])
  assert.deepEqual(parseFeed(''), [])
})

test('写真ページの頭の「画像N / M＞」を落とす', () => {
  const xml = (title: string) =>
    `<rss version="2.0"><channel><title>t</title><item><title>${title}</title><link>https://x/1</link></item></channel></rss>`
  assert.equal(parseFeed(xml('画像19 / 43＞新しい店ができた'))[0]?.title, '新しい店ができた')
  assert.equal(parseFeed(xml('＜画像8 / 11＞住みたい街のモール'))[0]?.title, '住みたい街のモール')
  assert.equal(parseFeed(xml('画像で見る新型'))[0]?.title, '画像で見る新型')

  const google = `<rss version="2.0"><channel><title>t</title><item><title>画像1 / 4＞店 - 媒体</title><link>https://x/1</link>
    <description>&lt;a&gt;画像1 / 4＞店&lt;/a&gt; 媒体</description><source url="https://m">媒体</source></item></channel></rss>`
  assert.equal(parseFeed(google)[0]?.excerpt, null)
})
