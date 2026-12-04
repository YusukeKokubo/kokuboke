import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import type { KnownItem } from '../store/watch'
import { parseFind, parseJudge, renderHits } from './judge'
import { pageText } from './page'

/** 宿の一覧を縮めたもの。検索のフォーム、写真だけのリンク、同じ飛び先への二度目のリンクを含む。 */
const LIST = `<html><head><title>熱海のホテル・旅館 - じゃらんnet</title><script>var x = 1</script></head><body>
<form action="/search"><input name="keyword"><select><option>大人</option></select>部屋タイプ 和室 洋室</form>
<ul>
<li><a href="/yad317924/?stayYear=2026&amp;stayMonth=12"><img src="a.jpg"></a>
<h2><a href="/yad317924/?stayYear=2026&amp;stayMonth=12">熱海後楽園ホテル</a></h2>
<dl><dt>1泊&nbsp;大人2名&nbsp;合計(税込)</dt><dd>45,320円～</dd></dl></li>
<li><h2><a href='https://www.jalan.net/yad382737/'>湯の宿 平鶴</a></h2><dd>33,999円～</dd></li>
<li><a href="javascript:void(0)">MAP</a></li>
</ul>${'<p>宿の説明が続く。</p>'.repeat(150)}</body></html>`

describe('ページの本文', () => {
  const page = pageText(LIST, 'https://www.jalan.net/220000/LRG_221100/')

  it('script とフォームを落とし、リンクは札にして URL は横に持つ', () => {
    assert.equal(page.title, '熱海のホテル・旅館 - じゃらんnet')
    assert.doesNotMatch(page.text, /var x|部屋タイプ/)
    assert.match(page.text, /熱海後楽園ホテル \[L1\]/)
    assert.match(page.text, /湯の宿 平鶴 \[L2\]/)
    assert.match(page.text, /1泊 大人2名 合計\(税込\)/)
    assert.equal(page.links.get('L1'), 'https://www.jalan.net/yad317924/?stayYear=2026&stayMonth=12')
    assert.equal(page.links.get('L2'), 'https://www.jalan.net/yad382737/')
    assert.equal(page.links.size, 2)
  })

  it('フォームを落とすと本文がほとんど残らないページは、フォームごと読む', () => {
    const wrapped = pageText('<body><form><p>お知らせ一覧</p><a href="/n/1">新しいお知らせ</a></form></body>', 'https://example.com/')
    assert.match(wrapped.text, /新しいお知らせ \[L1\]/)
  })
})

describe('AI の返事', () => {
  const url = 'https://www.jalan.net/220000/LRG_221100/'
  const page = pageText(LIST, url)
  const known: Record<string, KnownItem> = {
    'https://www.jalan.net/yad382737/': { title: '湯の宿 平鶴', price: 33999, seenAt: '2026-11-28T00:00:00Z' },
    'title:別の宿': { title: '別の宿', price: 30000, seenAt: '2026-11-28T00:00:00Z' },
  }

  it('札から URL を引き、無い札は捨てる。値段は数字に直す', () => {
    const raw = JSON.stringify({
      items: [
        { title: '熱海後楽園ホテル', link: 'L1', price: '45,320', price_label: '45,320円～' },
        { title: '湯の宿 平鶴', link: 'L2', price: 33999 },
        { title: '別の宿', link: 'L99', price: 25000 },
      ],
      hits: [],
      headline: '',
    })
    const { items, hits } = parseJudge(raw, page, known)
    assert.equal(hits.length, 0)
    assert.deepEqual(
      items.map((item) => [item.key, item.price]),
      [
        ['https://www.jalan.net/yad317924/?stayYear=2026&stayMonth=12', 45320],
        ['https://www.jalan.net/yad382737/', 33999],
        ['title:別の宿', 25000],
      ],
    )
  })

  it('知らせるのは初めて見たものと安くなったものだけ。前と同じ値段なら AI が選んでも止める', () => {
    const raw = JSON.stringify({
      items: [
        { title: '熱海後楽園ホテル', link: 'L1', price: 45320 },
        { title: '湯の宿 平鶴', link: 'L2', price: 33999 },
        { title: '別 の宿', link: null, price: 25000 },
      ],
      hits: [
        { n: 1, reason: '新しく出た' },
        { n: 2, reason: '同じ値段' },
        { n: 3, reason: '5,000円下がった' },
        { n: 3, reason: '重なり' },
        { n: 9 },
      ],
      headline: '別の宿が 25,000円に',
    })
    const judged = parseJudge(raw, page, known)
    assert.equal(judged.headline, '別の宿が 25,000円に')
    assert.deepEqual(
      judged.hits.map((item) => [item.title, item.previousPrice, item.reason]),
      [
        ['熱海後楽園ホテル', null, '新しく出た'],
        ['別 の宿', 30000, '5,000円下がった'],
      ],
    )

    // 会話に積む形。リンクのあるものはリンクにし、値下がりは前の値段を添える。
    const text = renderHits(judged, url)
    assert.match(text, /^\*\*別の宿が 25,000円に\*\*/)
    assert.match(text, /- \[熱海後楽園ホテル\]\(https:\/\/www\.jalan\.net\/yad317924\/\?stayYear=2026&stayMonth=12\)/)
    assert.match(text, /- 別 の宿 （前は 30,000円）\n {2}5,000円下がった/)
  })

  it('読めない返事は投げる（覚えを進めないため）', () => {
    assert.throws(() => parseJudge('読めない', page, known))
  })

  it('探した候補は http(s) だけを 3 つまで、重なりを落として取る', () => {
    const raw = JSON.stringify({
      name: '熱海の宿',
      pages: [
        { url: 'https://www.jalan.net/a', why: '一覧' },
        { url: 'javascript:alert(1)' },
        { url: 'https://www.jalan.net/a' },
        { url: 'https://example.com/b' },
        { url: 'https://example.com/c' },
        { url: 'https://example.com/d' },
      ],
    })
    assert.deepEqual(parseFind(raw), {
      name: '熱海の宿',
      pages: [
        { url: 'https://www.jalan.net/a', why: '一覧' },
        { url: 'https://example.com/b', why: '' },
        { url: 'https://example.com/c', why: '' },
      ],
    })
  })
})
