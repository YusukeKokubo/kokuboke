import { useCallback, useEffect, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { Eye, Lightbulb, Loader2, Target } from 'lucide-react'
import type { GoalOverview, GoalView, Plan } from '../../shared/types'
import { goalStatus } from '@/lib/goal'
import { topicLabel } from '@/lib/format'
import { topicHref, useSpace } from '@/lib/space'
import { useDocumentTitle } from '@/lib/title'
import { SpaceHeaderSlot } from '@/components/SpaceHeader'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'

/** 裏で何か走っとる間、終わるまで見に行く間隔。 */
const POLL_MS = 5000

/**
 * 目標とアイデアと見張りの一覧。目標を預けると AI が手順を立て、間隔ごとに一回分ずつ進めて知らせる。
 * アイデアは放り込むとすぐ一度だけ広げる。見張りは見に行くページを決めて、合う変化が出たら知らせる。
 * どれも会話なので、開けばそのまま返事できる。
 */
export default function GoalsPage() {
  const space = useSpace()
  useDocumentTitle('目標とアイデア')

  if (!space.goals) {
    return (
      <main className="flex flex-1 items-center justify-center p-8">
        <p className="text-muted-foreground text-sm">共有スペースに目標は無いよ</p>
      </main>
    )
  }

  return (
    <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col gap-4 px-3 py-3">
      <GoalList />
    </main>
  )
}

function GoalList() {
  const space = useSpace()
  const navigate = useNavigate()
  const [overview, setOverview] = useState<GoalOverview | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [text, setText] = useState('')
  const [sending, setSending] = useState<Plan['kind'] | null>(null)

  const load = useCallback(async () => {
    setOverview(await space.api.getGoals())
  }, [space])

  useEffect(() => {
    space.confirm()
    load().catch((cause: Error) => setError(cause.message))
  }, [space, load])

  const working = overview?.goals.some((row) => row.working) ?? false
  useEffect(() => {
    if (!working) return
    const timer = setInterval(() => load().catch(() => {}), POLL_MS)
    return () => clearInterval(timer)
  }, [working, load])

  async function create(kind: Plan['kind']) {
    setError(null)
    setSending(kind)
    try {
      const topic = await space.api.createGoal(text, kind)
      navigate(topicHref(space.home, topic))
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '預けられんかった')
      setSending(null)
    }
  }

  const goals = overview?.goals.filter((row) => row.plan.kind === 'goal') ?? []
  const ideas = overview?.goals.filter((row) => row.plan.kind === 'idea') ?? []
  const watches = overview?.goals.filter((row) => row.plan.kind === 'watch') ?? []

  return (
    <>
      <SpaceHeaderSlot>
        <div className="min-w-0">
          <h1 className="truncate text-base font-semibold">目標とアイデア</h1>
          <p className="text-muted-foreground truncate text-xs">預けた目標を AI が裏で進めて、進んだら知らせるよ</p>
        </div>
      </SpaceHeaderSlot>

      <section className="bg-card flex flex-col gap-2 rounded-xl border p-3">
        <Textarea
          value={text}
          onChange={(event) => setText(event.target.value)}
          placeholder={'例: 春までに AWS の資格を取りたい\n例: 子どもと週末に作れる工作のネタを集めたい\n例: 12 月の熱海で一人 2 万円以下の宿が出たら教えて'}
          rows={3}
          disabled={sending !== null}
        />
        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="outline" size="sm" disabled={!text.trim() || sending !== null} onClick={() => void create('watch')}>
            {sending === 'watch' ? <Loader2 className="animate-spin" /> : <Eye />}
            見張ってもらう
          </Button>
          <Button variant="outline" size="sm" disabled={!text.trim() || sending !== null} onClick={() => void create('idea')}>
            {sending === 'idea' ? <Loader2 className="animate-spin" /> : <Lightbulb />}
            アイデアとして置いとく
          </Button>
          <Button size="sm" disabled={!text.trim() || sending !== null} onClick={() => void create('goal')}>
            {sending === 'goal' ? <Loader2 className="animate-spin" /> : <Target />}
            目標として預ける
          </Button>
        </div>
      </section>

      {error && <p className="text-destructive text-sm">{error}</p>}
      {!error && overview === null && <p className="text-muted-foreground text-sm">読み込み中…</p>}

      {overview && !overview.hasDevice && (
        <p className="text-muted-foreground bg-card rounded-xl border px-3.5 py-2.5 text-xs leading-relaxed">
          この人の端末に Android のアプリが入っとらんで、通知は届かんよ。進めた中身は会話に残る。
        </p>
      )}

      {overview && (
        <>
          <GoalSection title="目標" rows={goals} empty="まだ目標が無いよ。上に書いて「目標として預ける」を押してみて。" />
          <GoalSection title="見張り" rows={watches} empty="見張ってほしいことを書いとくと、AI が見に行くページを決めて、合うものが出たら知らせるよ。" />
          <GoalSection title="アイデア" rows={ideas} empty="思いつきを放り込んどくと、AI が一度調べて広げるよ。" />
        </>
      )}
    </>
  )
}

function GoalSection({ title, rows, empty }: { title: string; rows: GoalView[]; empty: string }) {
  const space = useSpace()
  return (
    <section className="flex flex-col gap-2">
      <h2 className="text-muted-foreground text-xs font-medium tracking-wide">{title}</h2>
      {rows.length === 0 && <p className="text-muted-foreground py-4 text-center text-sm">{empty}</p>}
      {rows.map((row) => (
        <Link
          key={row.topic.slug}
          to={topicHref(space.home, row.topic.slug)}
          className="bg-card hover:bg-accent flex flex-col gap-1 rounded-xl border px-3.5 py-2.5"
        >
          <span className="truncate text-sm font-medium">{topicLabel(row.topic)}</span>
          {row.plan.kind === 'goal' && row.plan.outcome && (
            <span className="text-muted-foreground line-clamp-2 text-xs">{row.plan.outcome}</span>
          )}
          {row.plan.kind === 'watch' && <span className="text-muted-foreground line-clamp-2 text-xs">{row.plan.request}</span>}
          <span className="text-muted-foreground flex items-center gap-1 text-[11px]">
            {row.working && <Loader2 className="size-3 animate-spin" />}
            {goalStatus(row)}
          </span>
        </Link>
      ))}
    </section>
  )
}
