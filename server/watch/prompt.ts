import type { WatchItem, WatchPlan } from '../../shared/types'
import type { KnownItem } from '../store/watch'
import type { PageText } from './page'

/** 一回に拾い出させる数と、覚えとして見せる数。 */
export const MAX_ITEMS = 30
const MAX_KNOWN_SHOWN = 60

export function watchSystemPrompt(user: string): string {
  return `あなたは家族向けのチャットアプリの中で、「${user}」さんに頼まれた Web の見張り番をする係です。

- 返すのは指定された JSON 一つだけです。前置き、説明、作業の報告は書きません。
- ファイルの作成・編集・削除はしません。`
}

/** 見に行くページを決める。この仕事だけ Web を使わせる。 */
export function findPrompt(request: string, now: string): string {
  return `本人から、次のことを見張ってほしいと頼まれました。

<request>
${request}
</request>

いま: ${now}

これから決まった間隔で同じページを見に行き、頼まれたことに合う変化があれば知らせます。
その見に行くページを、WebSearch と WebFetch で実際に探して確かめて決めてください。

- 頼まれたものが一覧で並ぶページ（検索の結果や一覧）を選びます。記事や紹介のページは選びません。
- 場所・日付・人数・予算などの条件は、できるだけ URL の中に入れて、そのページを開くだけで絞り込まれた一覧が出るようにします。
  サイトの検索画面で条件を選んだときに付く URL の形を、実際のページから読み取ってください。
- 名前と値段（値段が関わる頼みごとなら）が、ページの本文に文字で載っているものにします。
  ログインが要るページ、開いてからスクリプトで中身を描くページは選びません。
- 本人がサイトを名指ししていれば、そのサイトにします。
- 挙げる前に、必ず WebFetch でそのページを開き、頼まれたことに合うものが名前と値段つきで並んでいるのを確かめます。
  確かめられなかったページは挙げません。日付が決まっている頼みごとで、日付を URL に入れられないサイトは、入れられるサイトより後にします。
- 候補を 3 つまで、よい順に挙げます。こちらで順に開いて、読めた最初のものを使います。

次の形の JSON だけを返してください。name は見張りの短い名前（20 字まで）、why はそのページを選んだ理由を本人向けに短く（40 字まで）。

{"name":"…","pages":[{"url":"https://…","why":"…"}]}`
}

function yen(value: number): string {
  return `${value.toLocaleString('ja-JP')}円`
}

function renderKnown(known: Record<string, KnownItem>): string {
  const rows = Object.values(known)
    .sort((a, b) => b.seenAt.localeCompare(a.seenAt))
    .slice(0, MAX_KNOWN_SHOWN)
  if (rows.length === 0) return '（まだ何も無い）'
  return rows.map((row) => `- ${row.title}${row.price !== null ? ` ${yen(row.price)}` : ''}`).join('\n')
}

export interface JudgeInput {
  request: string
  now: string
  page: PageText
  known: Record<string, KnownItem>
}

/** 取ってきたページを読ませて、拾い出しと知らせる判定を一度にさせる。材料は全部渡すので Web は塞ぐ。 */
export function judgePrompt({ request, now, page, known }: JudgeInput): string {
  const first = Object.keys(known).length === 0
  return `本人から、次のことを見張ってほしいと頼まれています。

<request>
${request}
</request>

いま: ${now}

いつも見に行っているページを、いま取ってきました。リンクは文字の後ろに [L12] の形の札で付けてあります。

<page title="${page.title.replace(/"/g, "'")}" url="${page.url}">
${page.text}${page.truncated ? '\n（長いので、ここから先は省いた）' : ''}
</page>

前に見たときに頼まれたことに合っていたもの（名前と、そのときの値段）:
<known>
${renderKnown(known)}
</known>

次の三つをしてください。

1. items: いまのページから、頼まれたことに合うもの（宿・商品・お知らせなど）を ${MAX_ITEMS} 件まで拾い出します。
   - 頼まれたことに書かれた値段・日付・評価などの縛りは厳しく守り、合わないものは入れません。前に見たかどうかは気にしません。
   - 一つの宿・商品は一件にまとめます。プランや色違いのように同じものの中で何通りもあるときは分けず、
     頼まれたことに合う中でいちばん安いものの値段を price にします。
     一人あたりと合計の両方が載っていれば合計を、税込みと税抜きがあれば税込みを price にします（回をまたいで比べるので、毎回そろえます）。
   - title はそのもの（宿・商品）の名前だけにします。プラン名や宣伝の文句は入れません。前に見たときと同じものは、同じ title で書きます。
   - link はそのものの詳しいページへの札（無ければ null）、price は比べるための値段の数字（円。無ければ null）、
     price_label は price にしたものの値段の書きぶりそのまま（「1泊 大人2名 合計 15,800円～」など）。プラン名を短く添えてもよいです。
2. hits: items のうち、本人に知らせるものを items の番号（1 から）で選びます。
   - ${first ? 'このページを見るのは今回が初めてです。items の中から、本人がいちばん喜びそうなものを選びます。' : 'known に無いもの（新しく合ったもの）と、known より安くなったものだけを選びます。known と同じ値段のものは選びません。'}
   - わずかな値動きは選びません。迷ったら選びません。知らせが多すぎると、本人は見なくなります。一つも無ければ空の配列にします。
   - reason は、なぜ知らせるかを一文で（40 字まで）。値段は数字で入れます。
3. headline は通知に出す一行です（50 字まで）。いちばんの目玉を先に書きます。hits が空なら空文字にします。

次の形の JSON だけを返してください。

{"items":[{"title":"…","link":"L12","price":15800,"price_label":"…"}],"hits":[{"n":1,"reason":"…"}],"headline":"…"}`
}

/** 普段の会話のプロンプトに添える、見張りの会話の説明と、最後に見たときに合っていたもの。 */
export function watchChatBlock(plan: WatchPlan, items: WatchItem[]): string {
  const rows = items.map(
    (item) => `- ${item.title}${item.priceLabel ? ` ${item.priceLabel}` : ''}${item.url ? ` ${item.url}` : ''}`,
  )
  return `<watch>
この会話は、本人が頼んだ見張りの会話です。あなたは間隔を空けて裏で同じページを見に行き、
頼まれたことに新しく合ったものや安くなったものを、この会話に積んで知らせています。
頼みごとと間隔は画面の上に出ていて、本人が直せます。条件を変えたいと言われたら、上の「直す」で頼みごとを書き換えるよう伝えます。

頼みごと: ${plan.request}
見に行っとるページ: ${plan.url ?? '（まだ決まっていない）'}
最後に見たとき（${plan.checkedAt ?? 'まだ見ていない'}）に合っていたもの:
${rows.length > 0 ? rows.join('\n') : '（無い）'}
</watch>`
}
