import { createHash } from 'node:crypto'
import type { GoalWork, WatchPlan } from '../../shared/types'
import { localTime } from '../../shared/date'
import { nameIfProvisional, runAgent, say, tell } from '../goal/talk'
import { changeWatch, readPlanOf } from '../store/goal'
import type { UserName } from '../store/paths'
import { clearWatchMemory, readWatchMemory, rememberItems, updateWatchMemory } from '../store/watch'
import { parseFind, parseJudge, renderHits, type Judged } from './judge'
import { readPage, type PageText } from './page'
import { findPrompt, judgePrompt, watchSystemPrompt } from './prompt'

/** ページを探すのは Web を何度も引くので長めに待つ。読むほうは材料を全部渡すので短い。 */
const FIND_TIMEOUT_MS = 10 * 60 * 1000
const JUDGE_TIMEOUT_MS = 5 * 60 * 1000

const WEEKDAYS = ['日', '月', '火', '水', '木', '金', '土']

/** 宿の日付のように年をまたぐ頼みごとがあるので、年まで渡す。 */
function nowLabel(at: Date): string {
  return `${at.getFullYear()}年${at.getMonth() + 1}月${at.getDate()}日（${WEEKDAYS[at.getDay()]}）${localTime(at)}`
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/** 最後に見た時刻と失敗を書く。読めなかった回も時刻は進める（すぐ叩き直して相手に迷惑をかけない）。 */
async function stamp(user: UserName, slug: string, at: string, error: string | null): Promise<void> {
  if (error) console.warn(`[watch] ${user} の ${slug}: ${error}`)
  await changeWatch(user, slug, (current) => ({ ...current, checkedAt: at, error }))
}

// --- 見に行くページを決める ---

/**
 * AI に Web を探させて、見に行くページを決める。候補を順に開き、本文が読めた最初の一つにする。
 * 決まったら会話にそう書き、前のページの覚えは消す。会話の名前が仮のままなら AI の付けたものにする。
 * 決まらなかったら null。続けて失敗したときは、最初の一回だけ会話に書く（見回りが探し直すたびに積まない）。
 */
async function findPage(user: UserName, slug: string, plan: WatchPlan, now: Date): Promise<WatchPlan | null> {
  const at = now.toISOString()
  try {
    const raw = await runAgent(user, slug, findPrompt(plan.request, nowLabel(now)), {
      systemPrompt: watchSystemPrompt(user),
      timeoutMs: FIND_TIMEOUT_MS,
    })
    const { name, pages } = parseFind(raw)
    if (pages.length === 0) throw new Error('見に行くページが見つからんかった')
    const failures: string[] = []
    for (const page of pages) {
      let text: PageText
      try {
        text = await readPage(page.url)
      } catch (error) {
        failures.push(`${page.url}: ${messageOf(error)}`)
        continue
      }
      await clearWatchMemory(user, slug)
      const next = await changeWatch(user, slug, (current) => ({ ...current, url: page.url, urlNote: page.why, error: null }))
      if (!next) return null
      await nameIfProvisional(user, slug, name)
      console.log(`[watch] ${user} の ${slug} の見に行くページを決めた（候補 ${pages.length} の ${failures.length + 1} 番目）`)
      const label = text.title.trim() || new URL(page.url).host
      await say(
        user,
        slug,
        `見に行くページを決めたよ: [${label}](${page.url})\n\n${page.why}\n\n${next.everyHours} 時間ごとに見に行って、新しく合うものや安くなったものが出たら知らせるね。`,
      )
      return next
    }
    console.warn(`[watch] ${user} の ${slug} の候補がどれも読めんかった\n  ${failures.join('\n  ')}`)
    throw new Error('AI が挙げたページがどれも読めんかった。頼みごとにサイトの名前を入れると当たりやすいよ')
  } catch (error) {
    const message = messageOf(error)
    await stamp(user, slug, at, message)
    if (!plan.error) await say(user, slug, `ごめん、見に行くページを決められんかった（${message}）。上の「ページを探し直す」でもう一度やってみるね。`)
    return null
  }
}

// --- 見に行って比べる ---

/**
 * 一回見る。知らせるものがあれば会話に積んで push を一通送る。
 *
 * 読めなかったときと AI が失敗したときは、覚えを直さずに失敗を書く。
 * 覚えを進めてしまうと、その回の値下がりを次の回にはもう「前と同じ」と見てしまう。
 */
async function checkPage(user: UserName, slug: string, plan: WatchPlan & { url: string }, now: Date): Promise<void> {
  const at = now.toISOString()
  const memory = await readWatchMemory(user, slug)
  const first = Object.keys(memory.known).length === 0

  let page: PageText
  let judged: Judged
  try {
    page = await readPage(plan.url)
  } catch (error) {
    await stamp(user, slug, at, messageOf(error))
    return
  }
  const textHash = createHash('sha256').update(page.text).digest('hex').slice(0, 16)
  if (memory.textHash === textHash) {
    await stamp(user, slug, at, null)
    console.log(`[watch] ${user} の ${slug}: 本文が前と同じ`)
    return
  }
  try {
    const raw = await runAgent(user, slug, judgePrompt({ request: plan.request, now: nowLabel(now), page, known: memory.known }), {
      systemPrompt: watchSystemPrompt(user),
      timeoutMs: JUDGE_TIMEOUT_MS,
      web: false,
    })
    judged = parseJudge(raw, page, memory.known)
  } catch (error) {
    await stamp(user, slug, at, messageOf(error) || 'AI が読めんかった')
    return
  }

  // 見ている間に頼みごとが書き換えられて（ページが外れて）いたら、古いページの覚えは残さない。
  const latest = await readPlanOf(user, slug)
  if (latest?.kind !== 'watch' || latest.url !== plan.url) return

  await updateWatchMemory(user, slug, (current) => ({ textHash, items: judged.items, known: rememberItems(current.known, judged.items, now) }))
  await stamp(user, slug, at, null)
  console.log(`[watch] ${user} の ${slug}: ${judged.items.length} 件、知らせる ${judged.hits.length}`)

  if (judged.hits.length > 0) {
    await say(user, slug, renderHits(judged, plan.url))
    await tell(user, slug, judged.headline)
  } else if (first) {
    await say(user, slug, 'いまは頼まれたことに合うものが見当たらんかった。出てきたら知らせるね。')
  }
}

/**
 * 見る。ページがまだ決まっていなければ（または refind なら）先に探す。
 * 重ならないようにするのは呼ぶ側（goal/jobs.ts の start）。
 */
export async function runWatch(
  user: UserName,
  slug: string,
  options: { refind: boolean; setWork: (work: GoalWork) => void; now?: Date },
): Promise<void> {
  const now = options.now ?? new Date()
  let plan = await readPlanOf(user, slug)
  if (plan?.kind !== 'watch') return
  if (options.refind || !plan.url) {
    plan = await findPage(user, slug, plan, now)
    if (!plan) return
    options.setWork('checking')
  }
  if (!plan.url) return
  await checkPage(user, slug, { ...plan, url: plan.url }, now)
}
