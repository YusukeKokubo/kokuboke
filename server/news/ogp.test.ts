import assert from 'node:assert/strict'
import { test } from 'node:test'
import { parseOgp, restoreTitle } from './ogp'

test('og:image を読み、相対の URL はページから組み立てる', () => {
  const html = `<html><head><meta content="/img/a.jpg" property="og:image">
    <meta property='og:title' content='見出し &amp; 続き'></head></html>`
  assert.deepEqual(parseOgp(html, 'https://example.com/news/1'), { title: '見出し & 続き', image: 'https://example.com/img/a.jpg' })
})

test('og:image が無ければ twitter:image、どちらも無ければ null', () => {
  assert.equal(parseOgp('<meta name="twitter:image" content="https://x/t.png">', 'https://x/').image, 'https://x/t.png')
  assert.deepEqual(parseOgp('<html></html>', 'https://x/'), { title: null, image: null })
  assert.equal(parseOgp('<meta property="og:image" content="javascript:alert(1)">', 'https://x/').image, null)
})

test('切れた見出しを og:title で戻し、末尾のサイト名は落とす', () => {
  assert.equal(restoreTitle('天国の ...', '天国の撮影会 | ITmedia', 'ITmedia'), '天国の撮影会')
  assert.equal(restoreTitle('天国の ...', '天国の撮影会', ''), '天国の撮影会')
  // 媒体名が合わなくても、区切りの後ろが短ければサイト名とみる。
  assert.equal(restoreTitle('天国の ...', '天国の撮影会 : 読売新聞', 'Yahoo!ニュース'), '天国の撮影会')
  // 全角と半角の括弧の違いは同じとみる。
  assert.equal(
    restoreTitle('[新型パジェロ]受注は好調 ...', '［新型パジェロ］受注は好調な立ち上がり（Web） - Yahoo!ニュース', 'Yahoo!ニュース'),
    '［新型パジェロ］受注は好調な立ち上がり（Web）',
  )
  assert.equal(
    restoreTitle('新型カムリが凱旋 ...', '新型カムリが凱旋！ セダン復権（LEVOLANT） | 自動車情報・ニュース - carview!', 'carview'),
    '新型カムリが凱旋！ セダン復権（LEVOLANT）',
  )
  // 頭が合わなければ触らない。切れていない見出しも触らない。
  assert.equal(restoreTitle('天国の ...', '別の記事', ''), '天国の ...')
  assert.equal(restoreTitle('切れていない', '切れていない | 媒体', '媒体'), '切れていない')
})
