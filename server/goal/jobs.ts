import type { GoalWork, Message, Plan } from '../../shared/types'
import { BadRequestError } from '../errors'
import { cluesOf } from '../lib/clues'
import { nowLabel } from '../lib/day'
import { changeGoal, changeIdea, changePlan, listPlans, MAX_GOALS, readPlanOf } from '../store/goal'
import { appendMessage, readAll } from '../store/log'
import type { UserName } from '../store/paths'
import { createTopic, locate } from '../store/topic'
import { readProfile } from '../store/user'
import { readWatchMemory } from '../store/watch'
import { runWatch } from '../watch/jobs'
import { watchChatBlock } from '../watch/prompt'
import { describeStepChanges, newGoalPlan, newIdeaPlan, newWatchPlan, parseDraft, parseWork } from './plan'
import { draftPrompt, expandPrompt, goalChatBlock, goalSystemPrompt, workPrompt } from './prompt'
import { nameIfProvisional, provisionalName, runAgent as runTopicAgent, say, tell } from './talk'

/** Web を何度も引くので長めに待つ。 */
const AGENT_TIMEOUT_MS = 10 * 60 * 1000

const REQUEST_CHARS = 2000

/** 裏で走っている仕事。同じ会話で重ねない。サーバーは一つのプロセスなのでメモリーで足りる。 */
const working = new Map<string, GoalWork>()

function key(user: UserName, slug: string): string {
  return `${user}:${slug}`
}

export function workOf(user: UserName, slug: string): GoalWork | null {
  return working.get(key(user, slug)) ?? null
}

/**
 * 裏で回す。同じ会話で何か走っていれば何もしない。working は呼んだその場で立つので、
 * 返事を返す前に画面へ載る。終わりを待ちたい見回りのために、終わる Promise を返す（投げない）。
 * 途中で仕事が移る（見張りが探し終えて見に行く）ときは、run が受け取る関数で札を替える。
 */
function start(user: UserName, slug: string, work: GoalWork, run: (setWork: (next: GoalWork) => void) => Promise<void>): Promise<void> {
  const k = key(user, slug)
  if (working.has(k)) return Promise.resolve()
  working.set(k, work)
  return run((next) => working.set(k, next))
    .catch((error) => console.error(`[goal] ${user} の ${slug} で ${work} に失敗しました`, error))
    .finally(() => working.delete(k))
}

/**
 * 計画を見て、次にやる仕事を裏で始める。アイデアは広げ、手順の無い目標は計画を立て、あとは一回分進める。
 * 見張りは見に行く。見に行くページがまだ無ければ（refind なら決まっていても）先に探す。
 */
export function startNext(user: UserName, slug: string, plan: Plan, options: { refind?: boolean } = {}): Promise<void> {
  if (plan.kind === 'watch') {
    const find = options.refind || !plan.url
    return start(user, slug, find ? 'finding' : 'checking', (setWork) => runWatch(user, slug, { refind: find, setWork }))
  }
  if (plan.kind === 'idea') return start(user, slug, 'expanding', () => expandIdea(user, slug))
  if (plan.steps.length === 0) return start(user, slug, 'drafting', () => draftGoal(user, slug))
  return start(user, slug, 'running', () => runGoal(user, slug))
}

/** 目標とアイデアの仕事。Web を何度も引くので長めに待つ。 */
function runAgent(user: UserName, slug: string, prompt: string): Promise<string> {
  return runTopicAgent(user, slug, prompt, { systemPrompt: goalSystemPrompt(user), timeoutMs: AGENT_TIMEOUT_MS })
}

async function conversationOf(user: UserName, slug: string): Promise<Message[]> {
  return readAll(user, await locate(user, slug))
}

// --- 作る ---

/**
 * 目標かアイデアか見張りを預かる。本人の言葉を最初の発言にした会話を作り、
 * 裏で計画づくりか、広げるか、見に行くページを探すのを始める。
 */
export async function createGoal(user: UserName, input: { text: string; kind: Plan['kind'] }): Promise<string> {
  const text = [...input.text.trim()].slice(0, REQUEST_CHARS).join('')
  if (!text) throw new BadRequestError('中身を書いてね')
  if ((await listPlans(user)).length >= MAX_GOALS) {
    throw new BadRequestError(`目標とアイデアと見張りは合わせて ${MAX_GOALS} 個までだよ。終わったものを消してから足してね`)
  }

  const topic = await createTopic(user, { name: provisionalName(text) })
  const folder = await locate(user, topic.slug)
  await appendMessage(user, folder, { id: crypto.randomUUID(), role: 'user', text, images: [], at: new Date().toISOString() })
  const fresh = { goal: newGoalPlan, idea: newIdeaPlan, watch: () => newWatchPlan(text) }[input.kind]
  const plan = await changePlan(user, topic.slug, fresh)
  if (plan) void startNext(user, topic.slug, plan)
  return topic.slug
}

/** アイデアを目標にする。会話はそのままで、計画づくりから始める。 */
export async function promoteIdea(user: UserName, slug: string): Promise<void> {
  // 広げとる最中に目標へ変えると、計画づくりが始まらんまま手順の無い目標が残る。
  if (workOf(user, slug)) throw new BadRequestError('いま広げとる最中だよ。終わってから押してね')
  const plan = await changeIdea(user, slug, () => newGoalPlan())
  if (!plan) throw new BadRequestError('アイデアではないよ')
  void startNext(user, slug, plan)
}

/**
 * 普段の会話で本人が発言したとき。返事待ちの問いがあれば外し（返事が来たので次から進める）、
 * 目標や見張りの会話ならプロンプトに添える計画を返す。
 */
export async function onReply(user: UserName, slug: string): Promise<string | undefined> {
  const plan = await readPlanOf(user, slug)
  if (plan?.kind === 'watch') return watchChatBlock(plan, (await readWatchMemory(user, slug)).items)
  if (plan?.kind !== 'goal') return undefined
  if (plan.ask) await changeGoal(user, slug, (current) => ({ ...current, ask: null }))
  return goalChatBlock(plan)
}

// --- 計画づくり ---

async function draftGoal(user: UserName, slug: string, now = new Date()): Promise<void> {
  const raw = await runAgent(
    user,
    slug,
    draftPrompt({ now: nowLabel(now), clues: await cluesOf(user, now), conversation: await conversationOf(user, slug) }),
  )
  const draft = parseDraft(raw)
  if (!draft) {
    console.error(`[goal] ${user} の ${slug} の計画を読めませんでした: ${raw.slice(0, 200)}`)
    await say(user, slug, 'ごめん、計画をうまく立てられんかった。上の「計画を立て直す」でもう一度やってみるね。')
    return
  }

  await nameIfProvisional(user, slug, draft.name)
  await changeGoal(user, slug, (current) => {
    return {
      ...current,
      outcome: draft.outcome,
      steps: draft.steps,
      everyDays: draft.everyDays,
      hour: draft.hour,
      ask: draft.ask,
      lastRunAt: now.toISOString(),
      previousSteps: null,
    }
  })
  const text = draft.ask ? `${draft.body}\n\n**${draft.ask.text}**` : draft.body
  await say(user, slug, text)
  await tell(user, slug, text)
}

// --- 進める ---

/**
 * 一回分だけ進める。始める前に「進めた」と書いて、その回の枠を取る。
 * CLI が落ちても読めなくても次の間隔まで待つ（見回りが毎分 CLI を起こし直さない）。
 */
async function runGoal(user: UserName, slug: string, now = new Date()): Promise<void> {
  const plan = await changeGoal(user, slug, (current) => ({ ...current, lastRunAt: now.toISOString() }))
  if (!plan) return

  const raw = await runAgent(
    user,
    slug,
    workPrompt({ now: nowLabel(now), profile: await readProfile(user), plan, conversation: await conversationOf(user, slug) }),
  )
  const work = parseWork(raw, plan.steps)
  if (!work) {
    console.error(`[goal] ${user} の ${slug} を進められませんでした: ${raw.slice(0, 200)}`)
    return
  }

  let changes: string[] = []
  await changeGoal(user, slug, (current) => {
    const next = { ...current, ask: work.ask }
    if (work.steps) {
      changes = describeStepChanges(current.steps, work.steps)
      if (changes.length > 0) {
        next.previousSteps = current.steps
        next.steps = work.steps
      }
    }
    return next
  })

  const parts = [work.body]
  if (work.ask) parts.push(`**${work.ask.text}**`)
  if (changes.length > 0) parts.push(['手順を直したよ（上の「戻す」で戻せる）', ...changes.map((line) => `- ${line}`)].join('\n'))
  const text = parts.join('\n\n')
  await say(user, slug, text)
  await tell(user, slug, work.body)
}

/** AI が最後に直す前の手順に戻す。 */
export async function revertSteps(user: UserName, slug: string): Promise<Plan> {
  const plan = await changeGoal(user, slug, (current) =>
    current.previousSteps ? { ...current, steps: current.previousSteps, previousSteps: null } : null,
  )
  if (!plan) throw new BadRequestError('戻せる直しが無いよ')
  return plan
}

// --- アイデア ---

async function expandIdea(user: UserName, slug: string, now = new Date()): Promise<void> {
  const raw = await runAgent(
    user,
    slug,
    expandPrompt({ now: nowLabel(now), clues: await cluesOf(user, now), conversation: await conversationOf(user, slug) }),
  )
  if (!raw.trim()) {
    console.error(`[goal] ${user} の ${slug} のアイデアを広げられませんでした`)
    return
  }
  await say(user, slug, raw.trim())
  await changeIdea(user, slug, (current) => ({ ...current, expandedAt: new Date().toISOString() }))
  await tell(user, slug, raw.trim())
}

/**
 * 触られないままひと月たったアイデアに、一度だけ聞く。CLI は起こさない。
 * 先に「聞いた」と書く。書いてから落ちても、毎分聞き直さない。聞いた時刻と発言の時刻を揃え、
 * 聞いた後に本人が触らん限り、二度は聞かない（isIdeaStale）。
 */
export async function nudgeIdea(user: UserName, slug: string): Promise<void> {
  const text = 'このアイデア、ひと月そのままになっとるよ。どうする？　進めるなら上の「目標にする」を押してね。もう要らんなら会話ごと消してもええよ。'
  const at = new Date().toISOString()
  await changeIdea(user, slug, (current) => ({ ...current, nudgedAt: at }))
  await say(user, slug, text, at)
  await tell(user, slug, text)
}
