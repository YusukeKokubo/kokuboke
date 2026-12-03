import fs from 'node:fs/promises'
import path from 'node:path'
import type { Plan, Topic } from '../../shared/types'
import { normalizePlan } from '../goal/plan'
import { NotFoundError } from '../errors'
import { topicDir, type TopicName, type UserName } from './paths'
import { listFolders, readTopic, resolveTopic } from './topic'

/** 一人が持てる目標とアイデアの数。見回りで CLI を起こす回数を抑える。 */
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

async function writePlan(user: UserName, folder: TopicName, plan: Plan): Promise<void> {
  await fs.writeFile(planFile(user, folder), JSON.stringify(plan, null, 2) + '\n')
}

/** 読んで直して書くを、会話ごとに一つずつ通す。裏の仕事と画面からの直しが重なることがある。 */
const queues = new Map<string, Promise<unknown>>()

async function serialize<T>(key: string, run: () => Promise<T>): Promise<T> {
  const previous = queues.get(key) ?? Promise.resolve()
  const result = previous.catch(() => {}).then(run)
  queues.set(key, result)
  try {
    return await result
  } finally {
    if (queues.get(key) === result) queues.delete(key)
  }
}

/**
 * URL の id から会話を探して計画を直す。会話の名前を変えるとフォルダ名も変わるので、
 * 書く直前に探し直す。change が null を返したら書かない。
 */
export async function changePlan(
  user: UserName,
  slug: string,
  change: (plan: Plan | null) => Plan | null,
): Promise<Plan | null> {
  return serialize(`${user}:${slug}`, async () => {
    const found = await resolveTopic(user, slug)
    if (!found) throw new NotFoundError('会話が見つからないよ')
    const next = change(await readPlan(user, found.folder))
    if (next) await writePlan(user, found.folder, next)
    return next
  })
}

export async function readPlanOf(user: UserName, slug: string): Promise<Plan | null> {
  const found = await resolveTopic(user, slug)
  if (!found) throw new NotFoundError('会話が見つからないよ')
  return readPlan(user, found.folder)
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
