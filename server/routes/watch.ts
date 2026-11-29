import { Hono, type Context } from 'hono'
import type { Watch, WatchDetail, WatchOverview, WatchView } from '../../shared/types'
import { NotFoundError } from '../errors'
import { readJson } from '../lib/body'
import { listDeviceTokens } from '../store/device'
import type { UserName } from '../store/paths'
import {
  addWatch,
  assertWatchInput,
  readHits,
  readWatch,
  readWatches,
  readWatchState,
  removeWatch,
  updateWatch,
} from '../store/watch'
import { isChecking, startCheck } from '../watch/jobs'
import { sourceOf } from '../watch/sources'
import { resolveSpace, spacePaths, type Space } from './space'

export const watch = new Hono()

/** 見張りは個人だけ。知らせは push で一人に届ける仕組みなので。共有スペースの経路は 404 にする。 */
function watchSpace(c: Context): Space {
  const space = resolveSpace(c)
  if (!space.watch) throw new NotFoundError('共有スペースに見張りは無いよ')
  return space
}

async function viewOf(user: UserName, row: Watch): Promise<WatchView> {
  const state = await readWatchState(user, row.id)
  return {
    ...row,
    source: sourceOf(row.url).name,
    checkedAt: state.checkedAt,
    error: state.error,
    itemCount: state.items.length,
    checking: isChecking(user, row.id),
  }
}

watch.on('GET', spacePaths('/watch'), async (c) => {
  const { user } = watchSpace(c)
  const watches = await readWatches(user)
  return c.json<WatchOverview>({
    watches: await Promise.all(watches.map((row) => viewOf(user, row))),
    hits: await readHits(user),
    hasDevice: (await listDeviceTokens(user)).length > 0,
  })
})

/** 足したらすぐ一回見る。読み手が合っとるか、その場で分かるように。 */
watch.on('POST', spacePaths('/watch'), async (c) => {
  const { user } = watchSpace(c)
  const created = await addWatch(user, assertWatchInput(await readJson(c.req.raw)))
  startCheck(user, created)
  return c.json(await viewOf(user, created), 201)
})

watch.on('GET', spacePaths('/watch/:id'), async (c) => {
  const { user } = watchSpace(c)
  const row = await readWatch(user, c.req.param('id') ?? '')
  const state = await readWatchState(user, row.id)
  return c.json<WatchDetail>({ watch: await viewOf(user, row), items: state.items })
})

watch.on('PUT', spacePaths('/watch/:id'), async (c) => {
  const { user } = watchSpace(c)
  const id = c.req.param('id') ?? ''
  const before = await readWatch(user, id)
  const updated = await updateWatch(user, id, assertWatchInput(await readJson(c.req.raw)))
  // URL を変えたら覚えは消えとるので、すぐ見直す。
  if (updated.url !== before.url && updated.enabled) startCheck(user, updated)
  return c.json(await viewOf(user, updated))
})

watch.on('DELETE', spacePaths('/watch/:id'), async (c) => {
  const { user } = watchSpace(c)
  await removeWatch(user, c.req.param('id') ?? '')
  return c.body(null, 204)
})

/** 今すぐ見る。数分かかるので裏で見て、画面は GET の checking を見て待つ。 */
watch.on('POST', spacePaths('/watch/:id/check'), async (c) => {
  const { user } = watchSpace(c)
  startCheck(user, await readWatch(user, c.req.param('id') ?? ''))
  // 本文の無い 202 は、画面が JSON として読もうとして落ちる。
  return c.json({ checking: true }, 202)
})
