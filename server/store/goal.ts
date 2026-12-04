import fs from 'node:fs/promises'
import path from 'node:path'
import type { GoalPlan, IdeaPlan, Plan, Topic, WatchPlan } from '../../shared/types'
import { normalizePlan } from '../goal/plan'
import { serialize } from '../lib/serialize'
import { topicDir, type TopicName, type UserName } from './paths'
import { listFolders, locate, readTopic } from './topic'

/** 一人が持てる目標とアイデアと見張りの数。見回りで CLI を起こす回数と、相手のサイトへの負担を抑える。 */
export const MAX_GOALS = 20

function planFile(user: UserName, folder: TopicName): string {
  return path.join(topicDir(user, folder), 'goal.json')
}

export async function readPlan(user: UserName, folder: TopicName): Promise<Plan | null> {
  try {
    return normalizePlan(JSON.parse(await fs.readFile(planFile(user, folder), 'utf8')))
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code
    if (code === 'ENOENT' || error instanceof SyntaxError) return null
    throw error
  }
}

export async function readPlanOf(user: UserName, slug: string): Promise<Plan | null> {
  return readPlan(user, await locate(user, slug))
}

/**
 * URL の id から会話を探して計画を直す。会話の名前を変えるとフォルダ名も変わるので、
 * 書く直前に探し直す。裏の仕事と画面からの直しが重なるので、会話ごとに一つずつ通す。
 * change が null を返したら書かない。
 */
export async function changePlan(
  user: UserName,
  slug: string,
  change: (plan: Plan | null) => Plan | null,
): Promise<Plan | null> {
  return serialize(`goal:${user}:${slug}`, async () => {
    const folder = await locate(user, slug)
    const next = change(await readPlan(user, folder))
    if (next) await fs.writeFile(planFile(user, folder), JSON.stringify(next, null, 2) + '\n')
    return next
  })
}

/** 目標のときだけ直す。目標でなければ何もせず null。 */
export async function changeGoal(user: UserName, slug: string, change: (plan: GoalPlan) => GoalPlan | null): Promise<GoalPlan | null> {
  const next = await changePlan(user, slug, (plan) => (plan?.kind === 'goal' ? change(plan) : null))
  return next?.kind === 'goal' ? next : null
}

/** アイデアのときだけ直す。 */
export async function changeIdea(user: UserName, slug: string, change: (plan: IdeaPlan) => Plan | null): Promise<Plan | null> {
  return changePlan(user, slug, (plan) => (plan?.kind === 'idea' ? change(plan) : null))
}

/** 見張りのときだけ直す。 */
export async function changeWatch(user: UserName, slug: string, change: (plan: WatchPlan) => WatchPlan | null): Promise<WatchPlan | null> {
  const next = await changePlan(user, slug, (plan) => (plan?.kind === 'watch' ? change(plan) : null))
  return next?.kind === 'watch' ? next : null
}

/** 計画の付いた会話。新しく話した順。 */
export async function listPlans(user: UserName): Promise<{ topic: Topic; plan: Plan }[]> {
  const folders = await listFolders(user)
  const rows = await Promise.all(
    folders.map(async (folder) => {
      const plan = await readPlan(user, folder)
      return plan ? { topic: await readTopic(user, folder), plan } : null
    }),
  )
  return rows
    .filter((row): row is { topic: Topic; plan: Plan } => row !== null)
    .sort((a, b) => (b.topic.lastMessageAt ?? b.topic.createdAt).localeCompare(a.topic.lastMessageAt ?? a.topic.createdAt))
}
