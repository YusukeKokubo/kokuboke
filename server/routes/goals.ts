import { Hono, type Context } from 'hono'
import type { GoalOverview, GoalState, GoalView, Plan } from '../../shared/types'
import { BadRequestError, NotFoundError } from '../errors'
import { createGoal, promoteIdea, revertSteps, startDraft, startExpand, startRun, workOf } from '../goal/jobs'
import { isEveryDays, isGoalHour, nextRunAt, normalizeSteps } from '../goal/plan'
import { readJson } from '../lib/body'
import { listDeviceTokens } from '../store/device'
import { changePlan, listPlans, readPlan } from '../store/goal'
import type { UserName } from '../store/paths'
import { requireTopic, resolveSpace, spacePaths, topicPaths, type Space } from './space'

export const goals = new Hono()

/** 目標は個人だけ。進めた知らせは push で一人に届ける仕組みなので。共有スペースの一覧は 404 にする。 */
function goalSpace(c: Context): Space {
  const space = resolveSpace(c)
  if (!space.goals) throw new NotFoundError('共有スペースに目標は無いよ')
  return space
}

function stateOf(user: UserName, slug: string, plan: Plan | null): GoalState {
  const next = plan?.kind === 'goal' ? nextRunAt(plan) : null
  return { plan, working: workOf(user, slug), nextAt: next?.toISOString() ?? null }
}

goals.on('GET', spacePaths('/goals'), async (c) => {
  const { user } = goalSpace(c)
  const rows: GoalView[] = (await listPlans(user)).map(({ topic, plan }) => ({ topic, ...stateOf(user, topic.slug, plan), plan }))
  return c.json<GoalOverview>({ goals: rows, hasDevice: (await listDeviceTokens(user)).length > 0 })
})

/** 目標かアイデアを預かる。会話を作って、その id を返す。計画づくりは裏で回す。 */
goals.on('POST', spacePaths('/goals'), async (c) => {
  const { user } = goalSpace(c)
  const body = await readJson<Record<string, unknown>>(c.req.raw)
  const text = typeof body.text === 'string' ? body.text : ''
  const kind = body.kind === 'idea' ? 'idea' : 'goal'
  return c.json({ topic: await createGoal(user, { text, kind }) }, 201)
})

/** 会話の頭に出す計画。共有スペースや計画の無い会話は plan が null。 */
goals.on('GET', topicPaths('/goal'), async (c) => {
  const { space, id, slug } = await requireTopic(c)
  if (!space.goals) return c.json<GoalState>({ plan: null, working: null, nextAt: null })
  return c.json<GoalState>(stateOf(space.user, slug, await readPlan(space.user, id)))
})

/** 本人が計画を直す。手順を直したら、AI の直しを戻す先は消す（本人の直しを上書きしない）。 */
goals.on('PUT', topicPaths('/goal'), async (c) => {
  const { space, slug } = await requireTopic(c)
  goalSpace(c)
  const body = await readJson<Record<string, unknown>>(c.req.raw)
  const plan = await changePlan(space.user, slug, (current) => {
    if (current?.kind !== 'goal') return null
    const next = { ...current }
    if (typeof body.outcome === 'string') next.outcome = body.outcome.trim().slice(0, 200)
    if (Array.isArray(body.steps)) {
      next.steps = normalizeSteps(body.steps)
      next.previousSteps = null
    }
    if (isEveryDays(body.everyDays)) next.everyDays = body.everyDays
    if (isGoalHour(body.hour)) next.hour = body.hour
    if (typeof body.paused === 'boolean') {
      next.paused = body.paused
      // 止めていた間の分をまとめて取り返さないよう、再開した日から数え直す。
      if (current.paused && !body.paused) next.lastRunAt = new Date().toISOString()
    }
    return next
  })
  if (!plan) throw new BadRequestError('目標ではないよ')
  return c.json<GoalState>(stateOf(space.user, slug, plan))
})

/** 今すぐ進める。計画がまだ無ければ計画を立て、アイデアなら広げる。画面は working を見て待つ。 */
goals.on('POST', topicPaths('/goal/run'), async (c) => {
  const { space, id, slug } = await requireTopic(c)
  goalSpace(c)
  const plan = await readPlan(space.user, id)
  if (!plan) throw new BadRequestError('目標ではないよ')
  if (plan.kind === 'idea') startExpand(space.user, slug)
  else if (plan.steps.length === 0) startDraft(space.user, slug)
  else startRun(space.user, slug)
  return c.json<GoalState>(stateOf(space.user, slug, plan), 202)
})

goals.on('POST', topicPaths('/goal/revert'), async (c) => {
  const { space, slug } = await requireTopic(c)
  goalSpace(c)
  return c.json<GoalState>(stateOf(space.user, slug, await revertSteps(space.user, slug)))
})

goals.on('POST', topicPaths('/goal/promote'), async (c) => {
  const { space, id, slug } = await requireTopic(c)
  goalSpace(c)
  await promoteIdea(space.user, slug)
  return c.json<GoalState>(stateOf(space.user, slug, await readPlan(space.user, id)), 202)
})
