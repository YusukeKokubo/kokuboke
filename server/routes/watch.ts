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
import { startWatch, workOf } from '../watch/jobs'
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
    checkedAt: state.checkedAt,
    error: state.error,
    itemCount: state.items.length,
    working: workOf(user, row.id),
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

/** 足したらすぐ、見に行くページを探して一回見る。数分かかるので裏で回す。 */
watch.on('POST', spacePaths('/watch'), async (c) => {
  const { user } = watchSpace(c)
  const created = await addWatch(user, assertWatchInput(await readJson(c.req.raw)))
  startWatch(user, created)
  return c.json(await viewOf(user, created), 201)
})

watch.on('GET', spacePaths('/watch/:id'), async (c) => {
  const { user } = watchSpace(c)
  const row = await readWatch(user, c.req.param('id') ?? '')
  const state = await readWatchState(user, row.id)
  return c.json<WatchDetail>({ watch: await viewOf(user, row), items: state.items })
})

/** 直す。頼みごとを変えたら、見に行くページを探し直す。 */
watch.on('PUT', spacePaths('/watch/:id'), async (c) => {
  const { user } = watchSpace(c)
  const { watch: updated, refind } = await updateWatch(user, c.req.param('id') ?? '', assertWatchInput(await readJson(c.req.raw)))
  if (refind && updated.enabled) startWatch(user, updated)
  return c.json(await viewOf(user, updated))
})

watch.on('DELETE', spacePaths('/watch/:id'), async (c) => {
  const { user } = watchSpace(c)
  await removeWatch(user, c.req.param('id') ?? '')
  return c.body(null, 204)
})

/** 今すぐ見る。ページがまだ決まっていなければ先に探す。画面は GET の working を見て待つ。 */
watch.on('POST', spacePaths('/watch/:id/check'), async (c) => {
  const { user } = watchSpace(c)
  startWatch(user, await readWatch(user, c.req.param('id') ?? ''))
  // 本文の無い 202 は、画面が JSON として読もうとして落ちる。
  return c.json({ working: true }, 202)
})

/** 見に行くページを探し直す。前のページの覚えは消える。 */
watch.on('POST', spacePaths('/watch/:id/find'), async (c) => {
  const { user } = watchSpace(c)
  startWatch(user, await readWatch(user, c.req.param('id') ?? ''), { refind: true })
  return c.json({ working: true }, 202)
})
