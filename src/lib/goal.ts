import type { GoalState, GoalWork } from '../../shared/types'

const TIME = new Intl.DateTimeFormat('ja-JP', { month: 'numeric', day: 'numeric', weekday: 'short', hour: '2-digit', minute: '2-digit' })

export const WORK_LABEL: Record<GoalWork, string> = {
  drafting: '計画を立てとる（数分かかる）',
  running: '進めとる（数分かかる）',
  expanding: '調べて広げとる（数分かかる）',
}

/** 一覧と会話の頭に出す、いまの様子の一行。 */
export function goalStatus(state: GoalState): string {
  const { plan } = state
  if (state.working) return WORK_LABEL[state.working]
  if (!plan) return ''
  if (plan.kind === 'idea') {
    return plan.expandedAt ? `${TIME.format(new Date(plan.expandedAt))} に広げた` : 'まだ広げとらん'
  }
  if (plan.steps.length === 0) return '計画がまだ無いよ'
  const done = plan.steps.filter((step) => step.state === 'done').length
  const live = plan.steps.filter((step) => step.state !== 'dropped').length
  const progress = `済み ${done}/${live}`
  if (done === live) return `${progress}・ぜんぶ済んだ`
  if (plan.ask) return `${progress}・返事待ち`
  if (plan.paused) return `${progress}・止めとる`
  return state.nextAt ? `${progress}・次は ${TIME.format(new Date(state.nextAt))}` : progress
}
