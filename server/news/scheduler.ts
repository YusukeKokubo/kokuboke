import { config } from '../config'
import { diaryDateOf, weekdayOf } from '../diary/clock'
import { listDeviceTokens } from '../store/device'
import { readInterests, readNewsSettings, readShelf, writeShelf } from '../store/news'
import { assertUser, type UserName } from '../store/paths'
import { buildShelf, deliverShelf, evolveInterests } from './jobs'

const TICK_MS = 60 * 1000

/** 棚づくりに失敗したら、この間を空けてから作り直す。RSS や CLI の一時的な不調を拾い直す。 */
const RETRY_MS = 30 * 60 * 1000
const MAX_TRIES = 3

/** 届ける時刻からこれだけ過ぎたら、もう朝の知らせではないので送らない。 */
const LATE_HOURS = 4

const running = new Set<string>()

/** その日の失敗の回数と最後の時刻。メモリーだけで持つ（再起動したら数え直してよい）。 */
const failures = new Map<string, { date: string; tries: number; at: number }>()

function canTry(user: string, date: string, now: Date): boolean {
  const row = failures.get(user)
  if (!row || row.date !== date) return true
  return row.tries < MAX_TRIES && now.getTime() - row.at >= RETRY_MS
}

function failed(user: string, date: string, now: Date): void {
  const row = failures.get(user)
  const tries = row && row.date === date ? row.tries + 1 : 1
  failures.set(user, { date, tries, at: now.getTime() })
}

export async function tickNews(user: UserName, now = new Date()): Promise<void> {
  const settings = await readNewsSettings(user)
  if (!settings.enabled) return
  // Android のシェルを入れていない人には届かない。棚も作らない。
  if ((await listDeviceTokens(user)).length === 0) return

  const today = diaryDateOf(now)
  let shelf = await readShelf(user, today)

  if (!shelf) {
    // 0〜4 時はまだ前の日の内。いまから前の日の棚を作っても、届ける朝はもう過ぎている。
    if (now.getHours() < 4) return
    if (!canTry(user, today, now)) return
    try {
      // 日曜は先に帳面を直してから、直した帳面で今朝の棚を作る。
      if (weekdayOf(today) === 0 && (await readInterests(user)).evolvedOn !== today) {
        await evolveInterests(user, now).catch((error) => console.error('[news] 帳面を直せませんでした', error))
      }
      shelf = await buildShelf(user, now)
    } catch (error) {
      failed(user, today, now)
      console.error(`[news] ${user} の ${today} の棚を作れませんでした`, error)
      return
    }
  }

  if (shelf.delivered) return
  const hour = now.getHours()
  // 4 時の締めのあと、届ける時刻まではまだ送らない。日付の境目（0〜4 時）は前の日の棚なので届けない。
  if (hour < settings.hour) return

  const late = hour >= settings.hour + LATE_HOURS
  const sent = late ? 0 : await deliverShelf(user, shelf)
  // 送ったあとに画面から開かれていることがあるので、読み直して印だけ足す。
  const latest = (await readShelf(user, today)) ?? shelf
  await writeShelf(user, { ...latest, delivered: { at: now.toISOString(), skipped: late } })
  console.log(late ? `[news] ${user} の ${today} は遅れたので届けなかった` : `[news] ${user} に今朝のまとめを届けた（端末 ${sent}）`)
}

function tick(): void {
  const now = new Date()
  for (const name of config.users) {
    if (running.has(name)) continue
    running.add(name)
    void tickNews(assertUser(name), now)
      .catch((error) => console.error(`[news] ${name} の見回りで失敗しました`, error))
      .finally(() => running.delete(name))
  }
}

/** 日記の見回りと同じ旗で動かす。手元の dev から家族の端末を鳴らさないため。 */
export function startNewsScheduler(): void {
  if (!config.diaryScheduler) {
    console.log('  news     : 見回りは止めてある（DIARY_SCHEDULER）')
    return
  }
  console.log('  news     : 一分ごとに見回る')
  setInterval(tick, TICK_MS)
  tick()
}
