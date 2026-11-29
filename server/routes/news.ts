import { Hono, type Context } from 'hono'
import type { NewsBook, NewsOverview } from '../../shared/types'
import { diaryDateOf } from '../diary/clock'
import { NotFoundError, BadRequestError } from '../errors'
import { readJson } from '../lib/body'
import { isBuilding, revertNewsRevision, startBuild, talkAbout } from '../news/jobs'
import { listDeviceTokens } from '../store/device'
import { assertDiaryDate } from '../store/diary'
import {
  assertInterests,
  assertNewsSettings,
  listShelfDates,
  readInterests,
  readNewsSettings,
  readRevisions,
  readShelf,
  updateCard,
  updateShelf,
  writeInterests,
  writeNewsSettings,
} from '../store/news'
import { resolveSpace, spacePaths, type Space } from './space'

export const news = new Hono()

/** 朝のまとめは個人だけ。共有スペースの経路は 404 にする。 */
function newsSpace(c: Context): Space {
  const space = resolveSpace(c)
  if (!space.news) throw new NotFoundError('共有スペースに朝のまとめは無いよ')
  return space
}

function cardParams(c: Context): { date: string; card: string } {
  return { date: assertDiaryDate(c.req.param('date') ?? ''), card: c.req.param('card') ?? '' }
}

news.on('GET', spacePaths('/news'), async (c) => {
  const { user } = newsSpace(c)
  const today = diaryDateOf(new Date())
  const dates = await listShelfDates(user)
  const shelf = (await readShelf(user, today)) ?? (dates[0] ? await readShelf(user, dates[0]) : null)
  return c.json<NewsOverview>({
    today,
    settings: await readNewsSettings(user),
    hasDevice: (await listDeviceTokens(user)).length > 0,
    building: isBuilding(user),
    shelf,
    dates,
  })
})

news.on('GET', spacePaths('/news/shelves/:date'), async (c) => {
  const { user } = newsSpace(c)
  const shelf = await readShelf(user, assertDiaryDate(c.req.param('date') ?? ''))
  if (!shelf) throw new NotFoundError('その日の棚は無いよ')
  return c.json(shelf)
})

/** 棚を開いた印。開いていない日のカードは、日曜の直しで外れとして数えない。 */
news.on('POST', spacePaths('/news/shelves/:date/viewed'), async (c) => {
  const { user } = newsSpace(c)
  const shelf = await updateShelf(user, assertDiaryDate(c.req.param('date') ?? ''), (current) =>
    current && !current.viewedAt ? { ...current, viewedAt: new Date().toISOString() } : null,
  )
  if (!shelf) throw new NotFoundError('その日の棚は無いよ')
  return c.body(null, 204)
})

/** 「もっと」「もういい」。同じものをもう一度押したら取り消し（null）。 */
news.on('POST', spacePaths('/news/shelves/:date/cards/:card/reaction'), async (c) => {
  const { user } = newsSpace(c)
  const { date, card } = cardParams(c)
  const body = await readJson<{ reaction?: unknown }>(c.req.raw)
  const reaction = body.reaction
  if (reaction !== 'more' && reaction !== 'less' && reaction !== null) throw new BadRequestError('反応の形が不正です')
  const updated = await updateCard(user, date, card, (item) => {
    if (reaction) item.reaction = reaction
    else delete item.reaction
  })
  if (!updated) throw new NotFoundError('そのカードは見つからないよ')
  return c.json(updated)
})

/** リンクを開いた印。画面はリンクをそのまま開き、こちらは横で印だけ付ける。 */
news.on('POST', spacePaths('/news/shelves/:date/cards/:card/opened'), async (c) => {
  const { user } = newsSpace(c)
  const { date, card } = cardParams(c)
  const updated = await updateCard(user, date, card, (item) => {
    item.openedAt ??= new Date().toISOString()
  })
  if (!updated) throw new NotFoundError('そのカードは見つからないよ')
  return c.body(null, 204)
})

/** 「この話をする」。カードを置いた会話を作って、その id を返す。 */
news.on('POST', spacePaths('/news/shelves/:date/cards/:card/talk'), async (c) => {
  const { user } = newsSpace(c)
  const { date, card } = cardParams(c)
  return c.json({ topic: await talkAbout(user, date, card) })
})

/** 今日の棚を作り直す。数分かかるので裏で作り、画面は GET /news の building を見て待つ。 */
news.on('POST', spacePaths('/news/build'), async (c) => {
  const { user } = newsSpace(c)
  startBuild(user)
  // 本文の無い 202 は、画面が JSON として読もうとして落ちる（Safari では
  // 「The string did not match the expected pattern」）。
  return c.json({ building: true }, 202)
})

news.on('PUT', spacePaths('/news/settings'), async (c) => {
  const { user } = newsSpace(c)
  const settings = assertNewsSettings(await readJson(c.req.raw))
  await writeNewsSettings(user, settings)
  return c.json(settings)
})

news.on('GET', spacePaths('/news/interests'), async (c) => {
  const { user } = newsSpace(c)
  return c.json<NewsBook>({ book: await readInterests(user), revisions: await readRevisions(user) })
})

/** 手で直した帳面。直しの記録には残さない（戻すのは AI の直しだけ）。 */
news.on('PUT', spacePaths('/news/interests'), async (c) => {
  const { user } = newsSpace(c)
  const book = assertInterests(await readJson(c.req.raw), await readInterests(user))
  await writeInterests(user, book)
  return c.json<NewsBook>({ book, revisions: await readRevisions(user) })
})

news.on('POST', spacePaths('/news/revisions/:id/revert'), async (c) => {
  const { user } = newsSpace(c)
  const book = await revertNewsRevision(user, c.req.param('id') ?? '')
  return c.json<NewsBook>({ book, revisions: await readRevisions(user) })
})
