import { config } from '../config'
import { assertUser, type UserName } from '../store/paths'
import { readWatches, readWatchState } from '../store/watch'
import { runWatch } from './jobs'

const TICK_MS = 60 * 1000

/** 夜は見に行かない。夜中に通知を鳴らさないため。止めていた間の分は朝いちばんに見る。 */
const QUIET_FROM = 22
const QUIET_UNTIL = 7

export function isQuiet(now: Date): boolean {
  const hour = now.getHours()
  return hour >= QUIET_FROM || hour < QUIET_UNTIL
}

/** 前に見てから間隔が過ぎたか。読めなかった回も「見た」に数える（すぐ叩き直して相手に迷惑をかけない）。 */
export function isDue(checkedAt: string | null, everyHours: number, now: Date): boolean {
  if (!checkedAt) return true
  return now.getTime() - new Date(checkedAt).getTime() >= everyHours * 60 * 60 * 1000
}

/** 一人分を順に見る。同じ人の見張りを並べて走らせると、CLI の順番待ちで詰まる。 */
export async function tickWatches(user: UserName, now = new Date()): Promise<void> {
  if (isQuiet(now)) return
  for (const watch of await readWatches(user)) {
    if (!watch.enabled) continue
    const state = await readWatchState(user, watch.id)
    if (!isDue(state.checkedAt, watch.everyHours, now)) continue
    // ページがまだ決まっていない（探すのに失敗した）見張りは、ここで探し直す。
    await runWatch(user, watch, { now }).catch((error) =>
      console.error(`[watch] ${user} の「${watch.name}」を見られませんでした`, error),
    )
  }
}

const running = new Set<string>()

function tick(): void {
  const now = new Date()
  for (const name of config.users) {
    if (running.has(name)) continue
    running.add(name)
    void tickWatches(assertUser(name), now)
      .catch((error) => console.error(`[watch] ${name} の見回りで失敗しました`, error))
      .finally(() => running.delete(name))
  }
}

/** 日記の見回りと同じ旗で動かす。手元の dev から家族の端末を鳴らさないため。 */
export function startWatchScheduler(): void {
  if (!config.diaryScheduler) {
    console.log('  watch    : 見回りは止めてある（DIARY_SCHEDULER）')
    return
  }
  console.log('  watch    : 一分ごとに見回る')
  setInterval(tick, TICK_MS)
  tick()
}
