import { Hono, type Context } from 'hono'
import type { GoalOverview, GoalState, GoalView, Plan } from '../../shared/types'
import { BadRequestError, NotFoundError } from '../errors'
import { createGoal, promoteIdea, revertSteps, startNext, workOf } from '../goal/jobs'
import { applyGoalPatch, nextRunAt } from '../goal/plan'
import { readJson } from '../lib/body'
import { listDeviceTokens } from '../store/device'
import { changeGoal, listPlans, readPlan } from '../store/goal'
import type { UserName } from '../store/paths'
import { requireTopic, resolveSpace, spacePaths, topicPaths, type Space } from './space'

export const goals = new Hono()

/** 目標は個人だけ。進めた知らせは push で一人に届ける仕組みなので。共有スペースの経路は 404 にする。 */
function assertGoals(space: Space): Space {
  if (!space.goals) throw new NotFoundError('共有スペースに目標は無いよ')
  return space
}

/** 目標の会話の経路。共有スペースなら 404。 */
async function requireGoalTopic(c: Context) {
  const found = await requireTopic(c)
  assertGoals(found.space)
  return { user: found.space.user, folder: found.id, slug: found.slug }
}

function stateOf(user: UserName, slug: string, plan: Plan | null): GoalState {
  const next = plan?.kind === 'goal' ? nextRunAt(plan) : null
  return { plan, working: workOf(user, slug), nextAt: next?.toISOString() ?? null }
}

goals.on('GET', spacePaths('/goals'), async (c) => {
  const { user } = assertGoals(resolveSpace(c))
  const rows: GoalView[] = (await listPlans(user)).map(({ topic, plan }) => ({ topic, ...stateOf(user, topic.slug, plan), plan }))
  return c.json<GoalOverview>({ goals: rows, hasDevice: (await listDeviceTokens(user)).length > 0 })
})

/** 目標かアイデアを預かる。会話を作って、その id を返す。計画づくりは裏で回す。 */
goals.on('POST', spacePaths('/goals'), async (c) => {
  const { user } = assertGoals(resolveSpace(c))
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

/** 本人が計画を直す。 */
goals.on('PUT', topicPaths('/goal'), async (c) => {
  const { user, slug } = await requireGoalTopic(c)
  const body = await readJson<unknown>(c.req.raw)
  const plan = await changeGoal(user, slug, (current) => applyGoalPatch(current, body, new Date()))
  if (!plan) throw new BadRequestError('目標ではないよ')
  return c.json<GoalState>(stateOf(user, slug, plan))
})

/** 今すぐ進める。計画がまだ無ければ計画を立て、アイデアなら広げる。画面は working を見て待つ。 */
goals.on('POST', topicPaths('/goal/run'), async (c) => {
  const { user, folder, slug } = await requireGoalTopic(c)
  const plan = await readPlan(user, folder)
  if (!plan) throw new BadRequestError('目標ではないよ')
  void startNext(user, slug, plan)
  return c.json<GoalState>(stateOf(user, slug, plan), 202)
})

goals.on('POST', topicPaths('/goal/revert'), async (c) => {
  const { user, slug } = await requireGoalTopic(c)
  return c.json<GoalState>(stateOf(user, slug, await revertSteps(user, slug)))
})

goals.on('POST', topicPaths('/goal/promote'), async (c) => {
  const { user, folder, slug } = await requireGoalTopic(c)
  await promoteIdea(user, slug)
  return c.json<GoalState>(stateOf(user, slug, await readPlan(user, folder)), 202)
})
