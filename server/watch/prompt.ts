import type { Watch } from '../../shared/types'
import { lineDiff, type Change } from './diff'

/** 素のページの変わり目を渡す長さ。長すぎると判定が遅くなる。 */
const MAX_DIFF_CHARS = 3000

export function watchSystemPrompt(user: string): string {
  return `あなたは家族向けのチャットアプリの中で、「${user}」さんに頼まれた Web ページの見張り番をする係です。

- 返すのは指定された JSON 一つだけです。前置き、説明、作業の報告は書きません。
- 材料はこちらが渡すものだけです。ファイルを探したり、Web を調べたりはしません。
- ファイルの作成・編集・削除はしません。`
}

function yen(value: number): string {
  return `${value.toLocaleString('ja-JP')}円`
}

function clip(text: string, limit: number): string {
  return text.length > limit ? `${text.slice(0, limit)}…（以下略）` : text
}

function renderChange(change: Change, n: number): string {
  const { item, kind, previous } = change
  const head = `[${n}] ${item.title}`
  if (kind === 'changed' && previous) {
    const { added, removed } = lineDiff(previous.detail, item.detail)
    const body = [
      added.length > 0 ? `増えた行:\n${added.map((line) => `+ ${line}`).join('\n')}` : '',
      removed.length > 0 ? `消えた行:\n${removed.map((line) => `- ${line}`).join('\n')}` : '',
    ]
      .filter(Boolean)
      .join('\n')
    return `${head}（前に見たときから本文が変わった）\n${clip(body, MAX_DIFF_CHARS)}`
  }
  const lines = [head]
  if (kind === 'cheaper' && previous?.price != null && item.price != null) {
    lines.push(`値下がり: ${yen(previous.price)} → ${yen(item.price)}（${item.priceLabel}）`)
  } else if (item.priceLabel) {
    lines.push(`${kind === 'new' ? '新しく見た: ' : ''}${item.priceLabel}`)
  } else if (kind === 'new') {
    lines.push('新しく見た')
  }
  if (item.detail) lines.push(item.price === null ? clip(item.detail, MAX_DIFF_CHARS) : item.detail)
  return lines.join('\n')
}

export interface JudgeInput {
  watch: Watch
  now: string
  /** 初めて見るページか。初回は「いま載っとるもの」全部から選ばせる。 */
  first: boolean
  changes: Change[]
}

export function judgePrompt({ watch, now, first, changes }: JudgeInput): string {
  const lead = first
    ? 'このページを見るのは今回が初めてです。いま載っているものを並べています。'
    : '前に見たときから変わったもの（新しく載った・値下がりした・本文が変わった）だけを並べています。'
  return `見張りの名前: ${watch.name}
見ているページ: ${watch.url}
いま: ${now}

本人が知らせてほしいこと（本人の言葉のまま）:
<condition>
${watch.condition}
</condition>

${lead}

<items>
${changes.map((change, index) => renderChange(change, index + 1)).join('\n\n')}
</items>

本人の条件に照らして、知らせる値打ちがあるものを選んでください。

- 条件に合わないものは選びません。条件に書かれた値段や日付の縛りは厳しく守ります。
- 「お得」は、同じページのほかのものと比べた相場や、値下がりの幅、クーポンで判断します。わずかな値動きは選びません。
- 迷ったら選びません。知らせが多すぎると、本人は見なくなります。
- 一つも無ければ hits を空の配列にします。
- reason は、なぜ知らせるかを一文で（40 字まで）。値段は数字で入れます。
- headline は通知に出す一行です（50 字まで）。いちばんの目玉を先に書きます。

次の形の JSON だけを返してください。

{"hits":[{"n":1,"reason":"…"}],"headline":"…"}`
}
