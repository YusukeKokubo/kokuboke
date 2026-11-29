import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { isJalan, parseJalan } from './sources/jalan'
import { parsePage } from './sources/page'
import { sourceOf } from './sources'

/** キーワード検索で日付を入れたときの箱（2026-11-29 に取った形を縮めたもの）。 */
const KEYWORD = `
<ul>
<li class="p-yadoCassette p-searchResultItem">
<dd class="p-searchResultItem__areaValues">静岡 &gt; <span class="keyword">熱海</span></dd>
<a href="javascript:openYadoSyosai('317924', '161_1_1', '1')" class="jlnpc-yadoCassette__link">
<li class="p-searchResultItem__thumbnail"><img src="https://cdn.jalan.jp/a.jpg" alt="施設"></li>
<h2 class="p-searchResultItem__facilityName">熱海後楽園ホテル</h2>
<span class="p-searchResultItem__summaryaverage-num">4.5</span>
<span class="p-searchResultItem__summarykuchikomi__totalNumber">
<span class="ji ji-bubble-outline"></span>4,211件
</span>
<dl class="p-searchResultItem__lowestPrice">
<dt class="p-searchResultItem__lowestPriceHead">最安料金(税込)</dt>
<dd>
<span class="p-searchResultItem__standard">(目安)</span>
<span class="p-searchResultItem__lowestPriceValue">45,320円<span class="u-fw-n u-fz-14">/人</span></span>
<span class="p-searchResultItem__lowestUnitPrice">(大人2名利用時)</span>
</dd>
</dl>
<a href="javascript:openPlanSyosai('317924', '03942785')" class="p-searchResultItem__planName">ベーシックプラン 夕･朝食付き</a>
<ul class="p-searchResultItem__horizontalLabels"><li>ポイント2%</li></ul>
</li>
</ul>`

/** 地域の一覧の箱。宿の番号は id に、プラン名は改行を挟んで入る。 */
const AREA = `
<li id="yadNo334510" class="p-yadoCassette p-searchResultItem js-searchResultItem">
<dd class="p-searchResultItem__areaValues">岐阜県 &gt; 飛騨高山・丹生川</dd>
<a class="jlnpc-yadoCassette__link" href="/yad334510/?roomCrack=200000&amp;adultNum=2">
<span><img src="https://cdn.jalan.jp/b.jpg" alt=""></span>
<h2 class="js-yadName p-searchResultItem__facilityName">東急ステイ飛騨高山\u3000結の湯</h2>
<dl class="p-searchResultItem__lowestPrice">
<dt class="p-searchResultItem__lowestPriceHead">
<span class="p-searchResultItem__headCell__totalNote">1泊&nbsp;大人2名&nbsp;合計(税込)</span>
</dt>
<dd>
<span class="p-searchResultItem__lowestPriceValue">15,800円～</span>
<span class="p-searchResultItem__lowestUnitPrice">1名&nbsp;7,900円～</span>
</dd>
</dl>
<span class="p-searchResultItem__summarykuchikomi__totalNumber"><span class="ji ji-bubble-outline"></span>543件</span>
<p class="jlnpc-coupon-inner">
<span class="jlnpc-coupon-price"><span>最大4,000円</span>のクーポン配布中<br><span>※利用条件あり</span>
<a class="jsc-modalTrigger" href="javascript:void(0)">クーポンGET</a>
</span></p>
<a href="/uw/uwp3200/uww3201init.do?yadNo=334510"
class="p-searchResultItem__planName jsc-planDetailLink">
【早期割28】早期割プラン（朝食付）
<ul class="p-searchResultItem__horizontalLabels"><li>ふるさと納税対象</li></ul>
</a>
</li>`

describe('じゃらんの読み手', () => {
  it('キーワード検索の一覧から、宿の番号・名前・値段を読む', () => {
    const [item, ...rest] = parseJalan(KEYWORD, 'https://www.jalan.net/uw/uwp2011/uww2011init.do')
    assert.equal(rest.length, 0)
    assert.equal(item!.key, '317924')
    assert.equal(item!.title, '熱海後楽園ホテル')
    assert.equal(item!.url, 'https://www.jalan.net/yad317924/')
    assert.equal(item!.price, 45320)
    assert.equal(item!.priceLabel, '45,320円 /人 (大人2名利用時)')
    assert.equal(item!.image, 'https://cdn.jalan.jp/a.jpg')
    assert.match(item!.detail, /エリア: 静岡 > 熱海/)
    assert.match(item!.detail, /評価 4\.5（4,211件）/)
    assert.match(item!.detail, /プラン: ベーシックプラン 夕･朝食付き/)
  })

  it('地域の一覧の書き方でも読む。&nbsp; は空白に、クーポンも拾う', () => {
    const [item] = parseJalan(AREA, 'https://www.jalan.net/220000/LRG_220200/')
    assert.equal(item!.key, '334510')
    assert.equal(item!.title, '東急ステイ飛騨高山 結の湯')
    assert.equal(item!.price, 15800)
    assert.equal(item!.priceLabel, '1泊 大人2名 合計(税込) 15,800円～ 1名 7,900円～')
    assert.match(item!.detail, /クーポン: 最大4,000円 のクーポン配布中/)
    assert.match(item!.detail, /プラン: 【早期割28】早期割プラン（朝食付）$/m)
    assert.doesNotMatch(item!.detail, /ふるさと納税/)
  })

  it('同じ宿が二度並んでも一件にする', () => {
    assert.equal(parseJalan(AREA + AREA, 'https://www.jalan.net/').length, 1)
  })

  it('URL で読み手を選ぶ', () => {
    assert.equal(isJalan('https://www.jalan.net/220000/'), true)
    assert.equal(isJalan('https://jalan.net.example.com/'), false)
    assert.equal(sourceOf('https://www.jalan.net/220000/').name, 'じゃらん')
    assert.equal(sourceOf('https://example.com/').name, 'ページ')
  })
})

describe('素のページの読み手', () => {
  it('本文だけを一件にする。script と style は落とす', () => {
    const html = `<html><head><title>お知らせ &amp; 新着</title><style>p{}</style></head>
<body><script>var a = 1</script><h1>入荷情報</h1><p>A が<br>入荷しました</p></body></html>`
    const [item] = parsePage(html, 'https://example.com/news')
    assert.equal(item!.title, 'お知らせ & 新着')
    assert.equal(item!.price, null)
    assert.equal(item!.detail, '入荷情報\nA が\n入荷しました')
  })
})
