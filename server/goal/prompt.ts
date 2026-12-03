import { GOAL_HOUR_FROM, GOAL_HOUR_TO, type GoalPlan, type Message } from '../../shared/types'
import { renderHistory } from '../agent/prompt'
import { renderClues, type Clues } from '../lib/clues'
import { MAX_STEPS } from './plan'

const STATE_LABEL = { todo: 'まだ', doing: '取りかかり中', done: '済み', dropped: 'やめた' } as const

/** 目標の中身。裏の仕事にも、普段の会話にも渡す。 */
export function renderGoal(plan: GoalPlan, options: { ids: boolean }): string {
  const steps = plan.steps.map(
    (step) => `- ${options.ids ? `id=${step.id} ` : ''}［${STATE_LABEL[step.state]}］${step.text}`,
  )
  return [`達成した姿: ${plan.outcome || '（まだ決めていない）'}`, '手順:', ...steps].join('\n')
}

/** 普段の会話のプロンプトに添える、目標の会話の説明と計画。 */
export function goalChatBlock(plan: GoalPlan): string {
  return `<goal>
この会話は、本人が預けた目標の会話です。あなたは間隔を空けて裏で一歩ずつ進め、その中身をこの会話に積んでいます。
計画は画面の上に出ていて、本人が手で直せます。

${renderGoal(plan, { ids: false })}
</goal>`
}

export function goalSystemPrompt(user: string): string {
  return `あなたは家族向けのチャットアプリの中で、「${user}」さんが預けた目標やアイデアを、裏で一歩ずつ進める係です。

- 書いたものは、その目標の会話に、あなたの発言として積まれます。本人はスマートフォンの通知から開いて読みます。
- 話し言葉で書きます。Markdown として整形されます。強調、箇条書き、表、リンクは使えます。画面が狭いので見出しは控えめに。
- 前置き（「承知しました」など）、作業の報告（「調べてみました」など）、最後のまとめは書きません。
- ファイルの作成・編集・削除はしません。
- 調べものには WebSearch と WebFetch を使えます。今の情報を確かめてから書きます。
- 調べものや確かめを本人に頼みません。確かめきれなかったことは一言そう書いて、次の回にあなたが確かめます。
  本人に頼むのは、本人にしかできないこと（勉強する、申し込む、決める）だけです。`
}

const PLAN_BLOCK = `本文のあとに、<plan> と </plan> の行で囲んだ JSON を一つだけ書きます。本文には JSON を書きません。`

const ASK_RULES = `- ask は、本人に決めてもらわないと先へ進めないときだけ使います。{"text":"問い","choices":["候補", ...]}。
  候補は押すだけで答えられる短い言葉で 2〜4 個。決めることが無ければ null。返事が来るまで、この目標は先へ進めません。`

/** 目標を預かったとき（アイデアから目標にしたときも）の計画づくり。 */
export function draftPrompt(input: { now: string; clues: Clues; conversation: Message[] }): string {
  const parts = renderClues(input.clues)
  parts.push(`<goal_conversation>\n${renderHistory(input.conversation)}\n</goal_conversation>`)
  parts.push(`いまは ${input.now} です。
<goal_conversation> は、本人がこの目標について書いたものです。これを預かって、計画を立ててください。

- name: 会話の見出し。12 字くらい。
- outcome: 達成した姿を一文で。期日や量が分かれば入れます。
- steps: 手順を 3〜${Math.min(8, MAX_STEPS)} 個。一つは、あなたが一回〜数回持ってくる分で進められる大きさにします。
  {"text":"手順","state":"todo"} の形で、最初の手順だけ state を "doing" にします。
- everyDays: 進める間隔（日）。1、2、3、7 のどれか。毎日少しずつ身につける学びは 1〜2、調べて決める計画は 2〜3、長く続くプロジェクトは 3〜7。
- hour: 持ってくる時刻（${GOAL_HOUR_FROM}〜${GOAL_HOUR_TO} 時）。本人の暮らしぶりから読めなければ ${GOAL_HOUR_FROM}。
${ASK_RULES}
  期日、予算、いまの力量のように、手順の立て方が変わる前提が分からないときに使います。

本文は、この計画をどう進めるつもりかを 3〜5 文で。手順は画面の上に並ぶので、本文で並べ直しません。
次にいつ、何を持ってくるかを最後に一言添えます。

${PLAN_BLOCK}
<plan>
{"name":"AWS の資格","outcome":"3 月末までに SAA に合格する","steps":[{"text":"出題範囲と配点を知る","state":"doing"},{"text":"弱い分野を見つける","state":"todo"}],"everyDays":1,"hour":21,"ask":null}
</plan>`)
  return parts.join('\n\n')
}

/** 間隔が来た目標を、一回分だけ進める。 */
export function workPrompt(input: { now: string; profile: string; plan: GoalPlan; conversation: Message[] }): string {
  const parts: string[] = []
  if (input.profile.trim()) parts.push(`<profile>\n${input.profile.trim()}\n</profile>`)
  parts.push(`<goal>\n${renderGoal(input.plan, { ids: true })}\n</goal>`)
  parts.push(`<goal_conversation>\n${renderHistory(input.conversation)}\n</goal_conversation>`)
  parts.push(`いまは ${input.now} です。
<goal> の目標を、一回分だけ進めてください。<goal_conversation> は、この目標のこれまでのやり取りです。

本文:
- 進めるのは「取りかかり中」の手順です。無ければ最初の「まだ」の手順です。
- 一回分は、本人が通知から開いて 5 分で読める量にします。例:
  - 学びなら、小さな単元を一つと、確かめの問いを三つ（答えは本文の最後に）
  - 計画なら、候補を調べて比べた表と、あなたのおすすめ
  - プロジェクトなら、次の一手の下調べと、具体的な進め方
- これまでに持ってきたものと同じものは繰り返しません。本人の返事があれば、それを踏まえて続けます。
- Web で調べたものは、本文の末尾に出典のリンクを添えます。

手順の直し（steps）:
- 本人の返事や今回の中身で、手順が済んだ、要らなくなった、足りないと分かったときだけ直します。
- 直すときは手順を全部並べます。今ある手順は id をそのまま付け、足す手順は id を付けません。
  state は "todo"、"doing"、"done"、"dropped" のどれか。手順は ${MAX_STEPS} 個まで。
- 直さないときは steps を書きません。
${ASK_RULES}

${PLAN_BLOCK}
<plan>
{"steps":[{"id":"a1b2c3d4","text":"出題範囲と配点を知る","state":"done"},{"id":"e5f6a7b8","text":"弱い分野を見つける","state":"doing"}],"ask":null}
</plan>`)
  return parts.join('\n\n')
}

/** 放り込まれたアイデアを、一度だけ広げる。 */
export function expandPrompt(input: { now: string; clues: Clues; conversation: Message[] }): string {
  const parts = renderClues(input.clues)
  parts.push(`<idea_conversation>\n${renderHistory(input.conversation)}\n</idea_conversation>`)
  parts.push(`いまは ${input.now} です。
<idea_conversation> は、本人が思いつきを放り込んだものです。これを一度だけ広げてください。

- WebSearch で、似たものがもうあるかを確かめます。あれば名前とリンクを挙げ、本人の思いつきとどこが違うかを書きます。
- やるとしたら何が要るか（お金、時間、道具、最初の一歩）を短く書きます。
- 本人の暮らしぶりや関心（<profile> や直近の会話）とつながるところがあれば触れます。
- 最後に、この思いつきを先へ進めるための問いを一つだけ置きます。
- 全体で、通知から開いて 3 分で読める量にします。`)
  return parts.join('\n\n')
}
