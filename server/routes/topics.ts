import { Hono } from 'hono'
import { HTTPException } from 'hono/http-exception'
import { ENGINES } from '../agent'
import { applyAutoName, applyAutoTag } from '../agent/auto'
import { limiter } from '../agent/queue'
import { BadRequestError } from '../errors'
import { readJson } from '../lib/body'
import { readFamilyActivity } from '../store/activity'
import type { UserName } from '../store/paths'
import { ensureTag } from '../store/tag'
import {
  createTopic,
  deleteTopic,
  listTopics,
  readTopic,
  renameTopic,
  shouldAutoName,
  updateTopic,
  writeTags,
} from '../store/topic'
import { assertEngine, requireTopic, resolveSpace, spacePaths, topicPaths } from './space'

export const topics = new Hono()

/** 人が選んだタグ名を確かめ、無いものは作る。重複は一つにまとめる。 */
async function ensureTags(user: UserName, raw: unknown): Promise<string[]> {
  if (!Array.isArray(raw) || raw.some((tag) => typeof tag !== 'string')) {
    throw new BadRequestError('タグの指定が不正です')
  }
  const names: string[] = []
  for (const name of raw as string[]) {
    const tag = await ensureTag(user, name)
    if (tag) names.push(tag)
  }
  return [...new Set(names)]
}

/** そのスペースで選べるエンジン。Antigravity は契約した本人の個人スペースにだけ出る。 */
topics.on('GET', spacePaths('/engines'), (c) => {
  const space = resolveSpace(c)
  return c.json(ENGINES.filter((engine) => space.engines.includes(engine.id)))
})

topics.get('/api/family/activity', async (c) => c.json({ entry: await readFamilyActivity() }))

topics.on('GET', spacePaths('/topics'), async (c) => {
  return c.json(await listTopics(resolveSpace(c).user))
})

topics.on('POST', spacePaths('/topics'), async (c) => {
  const space = resolveSpace(c)
  const { user } = space
  const body = await readJson<{
    name?: string
    engine?: string
    model?: string
    effort?: string
    tags?: unknown
  }>(c.req.raw)
  assertEngine(space, body.engine)
  return c.json(
    await createTopic(user, {
      name: String(body.name ?? ''),
      engine: body.engine,
      model: body.model,
      effort: body.effort,
      tags: body.tags === undefined ? [] : await ensureTags(user, body.tags),
    }),
    201,
  )
})

topics.on('GET', topicPaths(), async (c) => {
  const { space, id } = await requireTopic(c)
  return c.json(await readTopic(space.user, id))
})

topics.on('PATCH', topicPaths('/name'), async (c) => {
  const { space, id } = await requireTopic(c)
  const body = await readJson<{ name?: string }>(c.req.raw)
  if (typeof body.name !== 'string') {
    throw new BadRequestError('名前を入力してください')
  }
  const release = await limiter.acquire(space.busyKey(id))
  try {
    return c.json(await renameTopic(space.user, id, { name: body.name }))
  } finally {
    release()
  }
})

topics.on('PATCH', topicPaths('/model'), async (c) => {
  const { space, id } = await requireTopic(c)
  const body = await readJson<{ engine?: string; model?: string; effort?: string | null }>(c.req.raw)
  assertEngine(space, body.engine)
  return c.json(await updateTopic(space.user, id, body))
})

topics.on('PATCH', topicPaths('/tags'), async (c) => {
  const { space, id } = await requireTopic(c)
  const body = await readJson<{ tags?: unknown }>(c.req.raw)
  return c.json(await writeTags(space.user, id, await ensureTags(space.user, body.tags)))
})

topics.on('DELETE', topicPaths(), async (c) => {
  const { space, id } = await requireTopic(c)
  if (limiter.isBusy(space.busyKey(id))) {
    throw new HTTPException(409, { message: '前の返答をまだ書いています' })
  }
  await deleteTopic(space.user, id)
  return c.body(null, 204)
})

topics.on('POST', topicPaths('/name'), async (c) => {
  const { space, id } = await requireTopic(c)
  const release = await limiter.acquireWhenFree(space.busyKey(id))
  try {
    if (!(await shouldAutoName(space.user, id))) {
      return c.json(await readTopic(space.user, id))
    }
    return c.json(await applyAutoName(space.user, id))
  } finally {
    release()
  }
})

topics.on('POST', topicPaths('/tags'), async (c) => {
  const { space, id } = await requireTopic(c)
  const release = await limiter.acquireWhenFree(space.busyKey(id))
  try {
    return c.json(await applyAutoTag(space.user, id, { retag: true }))
  } finally {
    release()
  }
})
