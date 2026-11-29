import assert from 'node:assert/strict'
import { test } from 'node:test'
import { parseFeed, stripSiteName, unwrapLink } from './rss'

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

test('Bing: 飛び先から元記事の URL を取り出し、News:Source と News:Image を読む', () => {
  const xml = `<?xml version="1.0"?><rss version="2.0" xmlns:News="https://www.bing.com/news"><channel><title>x - Bingニュース</title>
    <item><title>電動アシスト自転車の売れ行き ...</title>
    <link>http://www.bing.com/news/apiclick.aspx?ref=FexRss&amp;aid=&amp;url=https%3a%2f%2fwww.example.jp%2fnews%2f1%2f&amp;mkt=ja-jp</link>
    <description>【新聞】 市場が好調だ。</description><pubDate>Wed, 25 Nov 2026 21:00:00 GMT</pubDate>
    <News:Source>例の新聞</News:Source><News:Image>http://www.bing.com/th?id=ONUT.x&amp;pid=News</News:Image></item></channel></rss>`
  const [item] = parseFeed(xml)
  assert.equal(item?.url, 'https://www.example.jp/news/1/')
  assert.equal(item?.source, '例の新聞')
  assert.equal(item?.image, 'http://www.bing.com/th?id=ONUT.x&pid=News')
  assert.equal(item?.excerpt, '【新聞】 市場が好調だ。')
})

test('元記事の URL が読めない飛び先は、そのまま残す', () => {
  assert.equal(unwrapLink('http://www.bing.com/news/apiclick.aspx?url=javascript%3aalert(1)'), 'http://www.bing.com/news/apiclick.aspx?url=javascript%3aalert(1)')
  assert.equal(unwrapLink('https://example.com/a?url=https%3a%2f%2fother'), 'https://example.com/a?url=https%3a%2f%2fother')
})

test('見出しの末尾のサイト名は、区切りの後ろに媒体名があるときだけ落とす', () => {
  assert.equal(stripSiteName('海の足湯へ！ | 【モトメガネ】バイク・オートバイ|自動車・クルマ', 'モトメガネ'), '海の足湯へ！')
  assert.equal(stripSiteName('e-MTB を公開 | 【公式】モノマックス（MonoMax）｜付録', 'monomax'), 'e-MTB を公開')
  assert.equal(stripSiteName('新型が出た - A - 媒体', '媒体'), '新型が出た - A')
  assert.equal(stripSiteName('A - B の話', '媒体'), 'A - B の話')
})

test('媒体名と合わなくても、「｜」「 | 」の後ろが短ければ落とす', () => {
  assert.equal(stripSiteName('札幌に新たな高速道路の構想｜Infoseekニュース', 'Bing'), '札幌に新たな高速道路の構想')
  assert.equal(stripSiteName('トヨタ新型カムリが凱旋（LEVOLANT） | 自動車情報・ニュース', 'carview'), 'トヨタ新型カムリが凱旋（LEVOLANT）')
  assert.equal(stripSiteName('ボトルネックは上流工程かもしれない。｜H.Iwasaki@Hexabase', 'note'), 'ボトルネックは上流工程かもしれない。')
  // 頭が短い、後ろが長い、区切りが「|」だけ（空白なし）のものは見出しの内とみる。
  assert.equal(stripSiteName('特集｜電動アシスト自転車の選び方', ''), '特集｜電動アシスト自転車の選び方')
  assert.equal(stripSiteName('電動アシスト自転車の新型が出た｜バッテリーが二倍に伸びて坂道も楽になったと評判の一台', ''), '電動アシスト自転車の新型が出た｜バッテリーが二倍に伸びて坂道も楽になったと評判の一台')
  assert.equal(stripSiteName('A|B と C の話題を十分に長く', ''), 'A|B と C の話題を十分に長く')
})
