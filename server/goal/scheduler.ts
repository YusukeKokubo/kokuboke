import { config } from '../config'
import { changePlan, listPlans } from '../store/goal'
import { assertUser, type UserName } from '../store/paths'
import { isQuiet } from '../watch/scheduler'
import { nudgeIdea, startRun, workOf } from './jobs'
import { isGoalDue, isIdeaStale } from './plan'

const TICK_MS = 60 * 1000

/**
 * 一人分を見回る。進める時が来た目標を裏で走らせ、ひと月触られていないアイデアに一度だけ聞く。
 * 夜は見張りと同じく何もしない。止めていた間の分は朝いちばんに進める。
 */
export async function tickGoals(user: UserName, now = new Date()): Promise<void> {
  if (isQuiet(now)) return
  for (const { topic, plan } of await listPlans(user)) {
    if (workOf(user, topic.slug)) continue
    if (plan.kind === 'goal' && isGoalDue(plan, now)) {
      console.log(`[goal] ${user} の「${topic.name}」を進める`)
      startRun(user, topic.slug)
    } else if (plan.kind === 'idea' && isIdeaStale(plan, topic.lastMessageAt ?? topic.createdAt, now)) {
      await nudgeIdea(user, topic.slug).catch((error) => {
        console.error(`[goal] ${user} の「${topic.name}」に聞けませんでした`, error)
        // 次の見回りで毎分聞き直さないよう、聞いたことにしておく。
        return changePlan(user, topic.slug, (current) =>
          current?.kind === 'idea' ? { ...current, nudgedAt: now.toISOString() } : null,
        )
      })
    }
  }
}

const running = new Set<string>()

function tick(): void {
  const now = new Date()
  for (const name of config.users) {
    if (running.has(name)) continue
    running.add(name)
    void tickGoals(assertUser(name), now)
      .catch((error) => console.error(`[goal] ${name} の見回りで失敗しました`, error))
      .finally(() => running.delete(name))
  }
}

/** config.scheduler の旗で動かす。手元の dev から家族の端末を鳴らさないため。 */
export function startGoalScheduler(): void {
  if (!config.scheduler) {
    console.log('  goal     : 見回りは止めてある（SCHEDULER）')
    return
  }
  console.log('  goal     : 一分ごとに見回る')
  setInterval(tick, TICK_MS)
  tick()
}
