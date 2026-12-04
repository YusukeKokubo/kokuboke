import { localDate } from '../../shared/date'
import {
  GOAL_EVERY_DAYS,
  GOAL_HOUR_FROM,
  GOAL_HOUR_TO,
  WATCH_EVERY_HOURS,
  type GoalAsk,
  type GoalEveryDays,
  type GoalPatch,
  type GoalPlan,
  type GoalStep,
  type GoalStepState,
  type IdeaPlan,
  type Plan,
  type WatchEveryHours,
  type WatchPatch,
  type WatchPlan,
} from '../../shared/types'

/** 手順の数の上限。会話の頭に並べるので、見渡せる数に抑える。 */
export const MAX_STEPS = 12
const STEP_CHARS = 80
const OUTCOME_CHARS = 200
const ASK_CHARS = 200
const CHOICE_CHARS = 20
const MAX_CHOICES = 4

/** 触られないままこれだけたったアイデアは、一度だけ「これどうする？」と聞く。 */
export const IDEA_NUDGE_DAYS = 30

const STATES: readonly GoalStepState[] = ['todo', 'doing', 'done', 'dropped']

export function newGoalPlan(): GoalPlan {
  return {
    kind: 'goal',
    outcome: '',
    steps: [],
    everyDays: 2,
    hour: GOAL_HOUR_FROM,
    paused: false,
    lastRunAt: null,
    ask: null,
    previousSteps: null,
  }
}

export function newIdeaPlan(): IdeaPlan {
  return { kind: 'idea', expandedAt: null, nudgedAt: null }
}

/** 見張りの頼みごとの長さ。そのまま毎回 AI に渡す。 */
export const WATCH_REQUEST_CHARS = 400

export function newWatchPlan(request: string): WatchPlan {
  return {
    kind: 'watch',
    request: str(request, WATCH_REQUEST_CHARS),
    url: null,
    urlNote: '',
    everyHours: 12,
    paused: false,
    checkedAt: null,
    error: null,
  }
}

function record(raw: unknown): Record<string, unknown> {
  return raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {}
}

function str(value: unknown, limit: number): string {
  return typeof value === 'string' ? [...value.trim()].slice(0, limit).join('') : ''
}

function dateOrNull(value: unknown): string | null {
  return typeof value === 'string' && !Number.isNaN(Date.parse(value)) ? value : null
}

export function isEveryDays(value: unknown): value is GoalEveryDays {
  return typeof value === 'number' && (GOAL_EVERY_DAYS as readonly number[]).includes(value)
}

export function isGoalHour(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= GOAL_HOUR_FROM && value <= GOAL_HOUR_TO
}

export function isWatchEveryHours(value: unknown): value is WatchEveryHours {
  return typeof value === 'number' && (WATCH_EVERY_HOURS as readonly number[]).includes(value)
}

export function isHttpUrl(value: string): boolean {
  try {
    const url = new URL(value)
    return url.protocol === 'https:' || url.protocol === 'http:'
  } catch {
    return false
  }
}

function isState(value: unknown): value is GoalStepState {
  return typeof value === 'string' && (STATES as readonly string[]).includes(value)
}

function normalizeStep(raw: unknown): GoalStep | null {
  const row = record(raw)
  const id = str(row.id, 40)
  const text = str(row.text, STEP_CHARS)
  if (!id || !text) return null
  return { id, text, state: isState(row.state) ? row.state : 'todo' }
}

export function normalizeSteps(raw: unknown): GoalStep[] {
  const seen = new Set<string>()
  return (Array.isArray(raw) ? raw : [])
    .map(normalizeStep)
    .filter((step): step is GoalStep => step !== null && !seen.has(step.id) && Boolean(seen.add(step.id)))
    .slice(0, MAX_STEPS)
}

export function normalizeAsk(raw: unknown): GoalAsk | null {
  const row = record(raw)
  const text = str(row.text, ASK_CHARS)
  if (!text) return null
  const choices = (Array.isArray(row.choices) ? row.choices : [])
    .map((choice) => str(choice, CHOICE_CHARS))
    .filter(Boolean)
    .slice(0, MAX_CHOICES)
  return { text, choices }
}

/** goal.json を読む。形の崩れた欄は既定に寄せる。目標でもアイデアでも見張りでもなければ null。 */
export function normalizePlan(raw: unknown): Plan | null {
  const row = record(raw)
  if (row.kind === 'idea') {
    return { kind: 'idea', expandedAt: dateOrNull(row.expandedAt), nudgedAt: dateOrNull(row.nudgedAt) }
  }
  if (row.kind === 'watch') {
    const base = newWatchPlan(typeof row.request === 'string' ? row.request : '')
    if (!base.request) return null
    const url = str(row.url, 2000)
    return {
      ...base,
      url: isHttpUrl(url) ? url : null,
      urlNote: str(row.urlNote, 200),
      everyHours: isWatchEveryHours(row.everyHours) ? row.everyHours : base.everyHours,
      paused: row.paused === true,
      checkedAt: dateOrNull(row.checkedAt),
      error: str(row.error, 300) || null,
    }
  }
  if (row.kind !== 'goal') return null
  const base = newGoalPlan()
  return {
    kind: 'goal',
    outcome: str(row.outcome, OUTCOME_CHARS),
    steps: normalizeSteps(row.steps),
    everyDays: isEveryDays(row.everyDays) ? row.everyDays : base.everyDays,
    hour: isGoalHour(row.hour) ? row.hour : base.hour,
    paused: row.paused === true,
    lastRunAt: dateOrNull(row.lastRunAt),
    ask: normalizeAsk(row.ask),
    previousSteps: row.previousSteps === null || row.previousSteps === undefined ? null : normalizeSteps(row.previousSteps),
  }
}

/**
 * 本人の直しを当てる。送られてきた欄のうち、形の合うものだけ使う。
 * 手順を直したら、AI の直しを戻す先は消す（戻すと本人の直しを消してしまう）。
 * 止めていたのを再開したら、その時から数え直す（止めていた間の分をまとめて取り返さない）。
 */
export function applyGoalPatch(current: GoalPlan, raw: unknown, now: Date): GoalPlan {
  const patch = record(raw) as Record<keyof GoalPatch, unknown>
  const next: GoalPlan = { ...current }
  if (typeof patch.outcome === 'string') next.outcome = str(patch.outcome, OUTCOME_CHARS)
  if (Array.isArray(patch.steps)) {
    next.steps = normalizeSteps(patch.steps)
    next.previousSteps = null
  }
  if (isEveryDays(patch.everyDays)) next.everyDays = patch.everyDays
  if (isGoalHour(patch.hour)) next.hour = patch.hour
  if (typeof patch.paused === 'boolean') {
    next.paused = patch.paused
    if (current.paused && !patch.paused) next.lastRunAt = now.toISOString()
  }
  return next
}

/**
 * 見張りの直しを当てる。頼みごとを変えたら、見に行くページも前の覚えも別物になるので
 * ページを外す（呼んだ側が探し直し、新しいページが決まったところで覚えを消す）。
 * 再開したら、その時から数え直す。
 */
export function applyWatchPatch(current: WatchPlan, raw: unknown, now: Date): WatchPlan {
  const patch = record(raw) as Record<keyof WatchPatch, unknown>
  const next: WatchPlan = { ...current }
  const request = typeof patch.request === 'string' ? str(patch.request, WATCH_REQUEST_CHARS) : ''
  if (request && request !== current.request) {
    next.request = request
    next.url = null
    next.urlNote = ''
    next.error = null
  }
  if (isWatchEveryHours(patch.everyHours)) next.everyHours = patch.everyHours
  if (typeof patch.paused === 'boolean') {
    next.paused = patch.paused
    if (current.paused && !patch.paused) next.checkedAt = now.toISOString()
  }
  return next
}

/** 次に見に行く時刻。止めているときと、まだ一度も見ていない（作った直後に裏で見とる）ときは null。 */
export function nextWatchAt(plan: WatchPlan): Date | null {
  if (plan.paused || !plan.checkedAt) return null
  return new Date(new Date(plan.checkedAt).getTime() + plan.everyHours * 60 * 60 * 1000)
}

/** 見に行く時が来たか。一度も見ていなければすぐ（作った直後の仕事が落ちたときの取り返し）。 */
export function isWatchDue(plan: WatchPlan, now: Date): boolean {
  if (plan.paused) return false
  const next = nextWatchAt(plan)
  return next === null || now.getTime() >= next.getTime()
}

/**
 * 次に進める時刻。前に進めた日から everyDays 日後の hour 時。
 * 止めているとき、返事待ち、計画がまだ無いとき、手順が全部済んだ（やめた）ときは null。
 */
export function nextRunAt(plan: GoalPlan): Date | null {
  if (plan.paused || plan.ask || !plan.lastRunAt) return null
  if (!plan.steps.some((step) => step.state === 'todo' || step.state === 'doing')) return null
  const day = new Date(`${localDate(new Date(plan.lastRunAt))}T00:00:00`)
  day.setDate(day.getDate() + plan.everyDays)
  day.setHours(plan.hour)
  return day
}

export function isGoalDue(plan: GoalPlan, now: Date): boolean {
  const next = nextRunAt(plan)
  return next !== null && now.getTime() >= next.getTime()
}

/** 触られないまま IDEA_NUDGE_DAYS 日たって、まだ聞いていないアイデアか。 */
export function isIdeaStale(plan: IdeaPlan, lastTouchedAt: string, now: Date): boolean {
  if (!plan.expandedAt) return false
  if (plan.nudgedAt && plan.nudgedAt >= lastTouchedAt) return false
  return now.getTime() - new Date(lastTouchedAt).getTime() >= IDEA_NUDGE_DAYS * 24 * 60 * 60 * 1000
}

/**
 * AI の返した手順を、今の手順に当てる。知っている id はそのまま使い、知らない id と
 * id の無いものには新しく振る。AI が書いた id を信じると、別の手順と取り違えることがある。
 */
export function mergeSteps(current: GoalStep[], proposed: unknown, newId: () => string = () => crypto.randomUUID().slice(0, 8)): GoalStep[] {
  const known = new Set(current.map((step) => step.id))
  const used = new Set<string>()
  const out: GoalStep[] = []
  for (const raw of Array.isArray(proposed) ? proposed : []) {
    const row = record(raw)
    const text = str(row.text, STEP_CHARS)
    if (!text) continue
    const given = str(row.id, 40)
    const id = given && known.has(given) && !used.has(given) ? given : newId()
    used.add(id)
    out.push({ id, text, state: isState(row.state) ? row.state : 'todo' })
    if (out.length >= MAX_STEPS) break
  }
  return out
}

/** 手順の直しを、会話の末尾に添える行にする。何も変わっていなければ空。 */
export function describeStepChanges(before: GoalStep[], after: GoalStep[]): string[] {
  const old = new Map(before.map((step) => [step.id, step]))
  const lines: string[] = []
  for (const step of after) {
    const prev = old.get(step.id)
    if (!prev) {
      lines.push(`足した: ${step.text}`)
      continue
    }
    if (prev.state !== step.state) {
      const label = { todo: 'まだ', doing: '取りかかる', done: '済み', dropped: 'やめた' }[step.state]
      lines.push(`${label}: ${step.text}`)
    } else if (prev.text !== step.text) {
      lines.push(`言い直した: ${prev.text} → ${step.text}`)
    }
  }
  const kept = new Set(after.map((step) => step.id))
  for (const step of before) if (!kept.has(step.id)) lines.push(`外した: ${step.text}`)
  return lines
}

/** 本文の後ろに `<plan>` と `</plan>` で囲んで返させた JSON を切り出す。 */
export function splitPlanBlock(raw: string): { body: string; data: Record<string, unknown> | null } {
  const open = raw.lastIndexOf('<plan>')
  if (open < 0) return { body: raw.trim(), data: null }
  const close = raw.indexOf('</plan>', open)
  const json = raw.slice(open + '<plan>'.length, close < 0 ? undefined : close).trim()
  const body = raw.slice(0, open).trim()
  try {
    return { body, data: record(JSON.parse(json.replace(/^```(?:json)?\s*|\s*```$/g, ''))) }
  } catch {
    return { body, data: null }
  }
}

export interface Draft {
  body: string
  name: string
  outcome: string
  steps: GoalStep[]
  everyDays: GoalEveryDays
  hour: number
  ask: GoalAsk | null
}

/** 計画づくりの返答を読む。手順が一つも無ければ null（作り直す）。 */
export function parseDraft(raw: string): Draft | null {
  const { body, data } = splitPlanBlock(raw)
  if (!data) return null
  const steps = mergeSteps([], data.steps)
  if (steps.length === 0) return null
  const base = newGoalPlan()
  return {
    body,
    name: str(data.name, 30),
    outcome: str(data.outcome, OUTCOME_CHARS),
    steps,
    everyDays: isEveryDays(data.everyDays) ? data.everyDays : base.everyDays,
    hour: isGoalHour(data.hour) ? data.hour : base.hour,
    ask: normalizeAsk(data.ask),
  }
}

export interface Work {
  body: string
  /** 直さなかったときは null。 */
  steps: GoalStep[] | null
  ask: GoalAsk | null
}

/** 進めた回の返答を読む。本文が空なら null。 */
export function parseWork(raw: string, current: GoalStep[]): Work | null {
  const { body, data } = splitPlanBlock(raw)
  if (!body) return null
  if (!data) return { body, steps: null, ask: null }
  const steps = Array.isArray(data.steps) ? mergeSteps(current, data.steps) : null
  return { body, steps: steps && steps.length > 0 ? steps : null, ask: normalizeAsk(data.ask) }
}
