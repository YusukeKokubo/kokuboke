import { config } from '../config'
import { isQuiet } from '../lib/day'
import { listPlans } from '../store/goal'
import { assertUser, type UserName } from '../store/paths'
import { nudgeIdea, startNext, workOf } from './jobs'
import { isGoalDue, isIdeaStale, isWatchDue } from './plan'

const TICK_MS = 60 * 1000

/**
 * 一人分を見回る。進める時が来た目標と見張りを一つずつ順に進め、ひと月触られていないアイデアに一度だけ聞く。
 * 並べて走らせると、その人の会話の枠を何分もふさいで、本人が送れなくなる。
 * 夜は何もしない。止めていた間の分は朝いちばんに進める。
 */
export async function tickGoals(user: UserName): Promise<void> {
  for (const { topic, plan } of await listPlans(user)) {
    const now = new Date()
    if (isQuiet(now)) return
    if (workOf(user, topic.slug)) continue
    if (plan.kind === 'goal' && isGoalDue(plan, now)) {
      console.log(`[goal] ${user} の「${topic.name}」を進める`)
      await startNext(user, topic.slug, plan)
    } else if (plan.kind === 'watch' && isWatchDue(plan, now)) {
      await startNext(user, topic.slug, plan)
    } else if (plan.kind === 'idea' && isIdeaStale(plan, topic.lastMessageAt ?? topic.createdAt, now)) {
      await nudgeIdea(user, topic.slug).catch((error) => console.error(`[goal] ${user} の「${topic.name}」に聞けませんでした`, error))
    }
  }
}

const running = new Set<string>()

function tick(): void {
  for (const name of config.users) {
    if (running.has(name)) continue
    running.add(name)
    void tickGoals(assertUser(name))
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
