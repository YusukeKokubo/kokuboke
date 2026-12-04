import { useCallback, useEffect, useRef, useState } from 'react'
import {
  ChevronDown,
  ChevronUp,
  Circle,
  CircleCheck,
  CircleDot,
  CircleX,
  ExternalLink,
  Eye,
  Lightbulb,
  Loader2,
  Pause,
  Pencil,
  Play,
  Plus,
  RotateCcw,
  Search,
  Target,
  Trash2,
  Zap,
} from 'lucide-react'
import {
  GOAL_EVERY_DAYS,
  GOAL_HOUR_FROM,
  GOAL_HOUR_TO,
  WATCH_EVERY_HOURS,
  type GoalEveryDays,
  type GoalPatch,
  type GoalPlan,
  type GoalState,
  type GoalStep,
  type GoalStepState,
  type WatchEveryHours,
  type WatchPatch,
  type WatchPlan,
} from '../../shared/types'
import { goalStatus } from '@/lib/goal'
import { useSpace } from '@/lib/space'
import { cn } from '@/lib/utils'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'

const POLL_MS = 5000

const NEXT_STATE: Record<GoalStepState, GoalStepState> = { todo: 'doing', doing: 'done', done: 'dropped', dropped: 'todo' }

const STATE_ICON = { todo: Circle, doing: CircleDot, done: CircleCheck, dropped: CircleX } as const

const EVERY_LABEL: Record<GoalEveryDays, string> = { 1: '毎日', 2: '2 日ごと', 3: '3 日ごと', 7: '週に一度' }

const HOURS = Array.from({ length: GOAL_HOUR_TO - GOAL_HOUR_FROM + 1 }, (_, i) => i + GOAL_HOUR_FROM)

const SELECT_CLASS = 'border-input bg-background h-8 rounded-md border px-2 text-xs'

const PLAN_ICON = { goal: Target, idea: Lightbulb, watch: Eye } as const

/**
 * 会話の頭に出す計画。目標なら手順と進め方、アイデアなら「目標にする」、見張りなら頼みごとと見に行くページ。
 * AI の問いが返事待ちなら、候補を押すだけで答えられるようにする（答えは普通の発言になる）。
 */
export function GoalPanel({
  topic,
  messageCount,
  busy,
  onAnswer,
  onWorked,
}: {
  topic: string
  /** 発言が増えたら読み直す。返事で返事待ちが外れるため。 */
  messageCount: number
  /** 会話が返答を書いとる間は、答えのボタンを押させない。 */
  busy: boolean
  onAnswer: (text: string) => void
  /** 裏の仕事が終わった。会話を読み直させる。 */
  onWorked: () => void
}) {
  const space = useSpace()
  const [state, setState] = useState<GoalState | null>(null)
  const [open, setOpen] = useState(false)
  const [editing, setEditing] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const wasWorking = useRef(false)
  // 親は返答を書いとる間に何度も描き直すので、渡される関数は毎回変わる。読み直しの引き金にしない。
  const worked = useRef(onWorked)
  useEffect(() => {
    worked.current = onWorked
  })

  const load = useCallback(async () => {
    const next = await space.api.getGoal(topic)
    setState(next)
    if (wasWorking.current && !next.working) worked.current()
    wasWorking.current = next.working !== null
  }, [space, topic])

  useEffect(() => {
    load().catch(() => {})
  }, [load, messageCount])

  useEffect(() => {
    if (!state?.working) return
    const timer = setInterval(() => load().catch(() => {}), POLL_MS)
    return () => clearInterval(timer)
  }, [state?.working, load])

  async function act(run: () => Promise<GoalState>) {
    setError(null)
    try {
      const next = await run()
      setState(next)
      wasWorking.current = next.working !== null
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'うまくいかんかった')
    }
  }

  const plan = state?.plan
  if (!state || !plan) return null

  const ask = plan.kind === 'goal' && !state.working ? plan.ask : null
  const Icon = PLAN_ICON[plan.kind]

  return (
    <section className="bg-card flex max-h-[50vh] flex-col gap-2 overflow-y-auto rounded-xl border px-3 py-2">
      <button type="button" onClick={() => setOpen((value) => !value)} className="flex items-center gap-2 text-left">
        <Icon className="size-4 shrink-0" />
        <span className="min-w-0 flex-1">
          {plan.kind === 'goal' && plan.outcome && <span className="line-clamp-1 text-xs font-medium">{plan.outcome}</span>}
          {plan.kind === 'watch' && <span className="line-clamp-1 text-xs font-medium">{plan.request}</span>}
          <span className="text-muted-foreground flex items-center gap-1 text-[11px]">
            {state.working && <Loader2 className="size-3 animate-spin" />}
            {plan.kind === 'idea' && !state.working ? 'アイデア・' : ''}
            {goalStatus(state)}
          </span>
        </span>
        {open ? <ChevronUp className="size-4 shrink-0" /> : <ChevronDown className="size-4 shrink-0" />}
      </button>

      {ask && (
        <div className="flex flex-col gap-1.5 border-t pt-2">
          <p className="text-xs leading-relaxed">{ask.text}</p>
          <div className="flex flex-wrap gap-1.5">
            {ask.choices.map((choice) => (
              <Button key={choice} variant="outline" size="sm" disabled={busy} onClick={() => onAnswer(choice)}>
                {choice}
              </Button>
            ))}
          </div>
          <p className="text-muted-foreground text-[11px]">ほかの答えは下に書いてね</p>
        </div>
      )}

      {open && plan.kind === 'idea' && (
        <div className="flex flex-wrap gap-2 border-t pt-2">
          <Button size="sm" disabled={state.working !== null} onClick={() => void act(() => space.api.promoteIdea(topic))}>
            <Target />
            目標にする
          </Button>
          <Button variant="outline" size="sm" disabled={state.working !== null} onClick={() => void act(() => space.api.runGoal(topic))}>
            <Zap />
            広げ直す
          </Button>
        </div>
      )}

      {open && plan.kind === 'goal' && !editing && (
        <GoalBody
          plan={plan}
          working={state.working !== null}
          onSave={(patch) => act(() => space.api.saveGoal(topic, patch))}
          onRun={() => act(() => space.api.runGoal(topic))}
          onRevert={() => act(() => space.api.revertGoal(topic))}
          onEdit={() => setEditing(true)}
        />
      )}

      {open && plan.kind === 'goal' && editing && (
        <GoalEditor
          plan={plan}
          onCancel={() => setEditing(false)}
          onSave={async (patch) => {
            await act(() => space.api.saveGoal(topic, patch))
            setEditing(false)
          }}
        />
      )}

      {open && plan.kind === 'watch' && !editing && (
        <WatchBody
          plan={plan}
          working={state.working !== null}
          onSave={(patch) => act(() => space.api.saveGoal(topic, patch))}
          onRun={() => act(() => space.api.runGoal(topic))}
          onFind={() => act(() => space.api.findWatch(topic))}
          onEdit={() => setEditing(true)}
        />
      )}

      {open && plan.kind === 'watch' && editing && (
        <WatchEditor
          plan={plan}
          onCancel={() => setEditing(false)}
          onSave={async (patch) => {
            await act(() => space.api.saveGoal(topic, patch))
            setEditing(false)
          }}
        />
      )}

      {error && <p className="text-destructive text-xs">{error}</p>}
    </section>
  )
}

function GoalBody({
  plan,
  working,
  onSave,
  onRun,
  onRevert,
  onEdit,
}: {
  plan: GoalPlan
  working: boolean
  onSave: (patch: GoalPatch) => Promise<void>
  onRun: () => Promise<void>
  onRevert: () => Promise<void>
  onEdit: () => void
}) {
  function cycle(step: GoalStep) {
    void onSave({ steps: plan.steps.map((row) => (row.id === step.id ? { ...row, state: NEXT_STATE[row.state] } : row)) })
  }

  return (
    <div className="flex flex-col gap-2 border-t pt-2">
      {plan.steps.length > 0 && (
        <ol className="flex flex-col gap-1">
          {plan.steps.map((step) => {
            const Icon = STATE_ICON[step.state]
            return (
              <li key={step.id} className="flex items-start gap-2 text-xs">
                <button type="button" aria-label="状態を変える" onClick={() => cycle(step)} className="mt-px shrink-0">
                  <Icon className={cn('size-4', step.state === 'doing' && 'text-primary', step.state !== 'doing' && 'text-muted-foreground')} />
                </button>
                <span className={cn('leading-relaxed', step.state === 'dropped' && 'text-muted-foreground line-through', step.state === 'done' && 'text-muted-foreground')}>
                  {step.text}
                </span>
              </li>
            )
          })}
        </ol>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <select
          className={SELECT_CLASS}
          value={plan.everyDays}
          onChange={(event) => void onSave({ everyDays: Number(event.target.value) as GoalEveryDays })}
          aria-label="進める間隔"
        >
          {GOAL_EVERY_DAYS.map((days) => (
            <option key={days} value={days}>
              {EVERY_LABEL[days]}
            </option>
          ))}
        </select>
        <select
          className={SELECT_CLASS}
          value={plan.hour}
          onChange={(event) => void onSave({ hour: Number(event.target.value) })}
          aria-label="進める時刻"
        >
          {HOURS.map((hour) => (
            <option key={hour} value={hour}>
              {hour} 時
            </option>
          ))}
        </select>
        <Button variant="ghost" size="sm" onClick={() => void onSave({ paused: !plan.paused })}>
          {plan.paused ? <Play /> : <Pause />}
          {plan.paused ? '再開する' : '止める'}
        </Button>
      </div>

      <div className="flex flex-wrap gap-2">
        <Button size="sm" disabled={working} onClick={() => void onRun()}>
          <Zap />
          {plan.steps.length === 0 ? '計画を立て直す' : '今すぐ進める'}
        </Button>
        <Button variant="outline" size="sm" onClick={onEdit}>
          <Pencil />
          直す
        </Button>
        {plan.previousSteps && (
          <Button variant="outline" size="sm" onClick={() => void onRevert()}>
            <RotateCcw />
            AI の直しを戻す
          </Button>
        )}
      </div>
    </div>
  )
}

function GoalEditor({
  plan,
  onCancel,
  onSave,
}: {
  plan: GoalPlan
  onCancel: () => void
  onSave: (patch: GoalPatch) => Promise<void>
}) {
  const [outcome, setOutcome] = useState(plan.outcome)
  const [steps, setSteps] = useState<GoalStep[]>(plan.steps)
  const [saving, setSaving] = useState(false)

  function change(id: string, text: string) {
    setSteps((rows) => rows.map((row) => (row.id === id ? { ...row, text } : row)))
  }

  return (
    <div className="flex flex-col gap-2 border-t pt-2">
      <label className="text-muted-foreground text-[11px]" htmlFor="goal-outcome">
        達成した姿
      </label>
      <Textarea id="goal-outcome" rows={2} value={outcome} onChange={(event) => setOutcome(event.target.value)} />
      <span className="text-muted-foreground text-[11px]">手順</span>
      {steps.map((step) => (
        <div key={step.id} className="flex items-center gap-1">
          <Input value={step.text} onChange={(event) => change(step.id, event.target.value)} className="h-8 text-xs" />
          <Button
            variant="ghost"
            size="icon"
            aria-label="手順を消す"
            onClick={() => setSteps((rows) => rows.filter((row) => row.id !== step.id))}
          >
            <Trash2 />
          </Button>
        </div>
      ))}
      <Button
        variant="ghost"
        size="sm"
        className="self-start"
        onClick={() => setSteps((rows) => [...rows, { id: crypto.randomUUID().slice(0, 8), text: '', state: 'todo' }])}
      >
        <Plus />
        手順を足す
      </Button>
      <div className="flex justify-end gap-2">
        <Button variant="ghost" size="sm" onClick={onCancel}>
          やめる
        </Button>
        <Button
          size="sm"
          disabled={saving}
          onClick={async () => {
            setSaving(true)
            await onSave({ outcome, steps: steps.filter((step) => step.text.trim()) })
            setSaving(false)
          }}
        >
          保存する
        </Button>
      </div>
    </div>
  )
}

function WatchBody({
  plan,
  working,
  onSave,
  onRun,
  onFind,
  onEdit,
}: {
  plan: WatchPlan
  working: boolean
  onSave: (patch: WatchPatch) => Promise<void>
  onRun: () => Promise<void>
  onFind: () => Promise<void>
  onEdit: () => void
}) {
  return (
    <div className="flex flex-col gap-2 border-t pt-2">
      <p className="text-xs leading-relaxed whitespace-pre-wrap">{plan.request}</p>
      {plan.url && (
        <a href={plan.url} target="_blank" rel="noreferrer" className="text-primary flex items-start gap-1 text-xs">
          <ExternalLink className="mt-0.5 size-3 shrink-0" />
          <span className="break-all">{plan.urlNote || plan.url}</span>
        </a>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <select
          className={SELECT_CLASS}
          value={plan.everyHours}
          onChange={(event) => void onSave({ everyHours: Number(event.target.value) as WatchEveryHours })}
          aria-label="見に行く間隔"
        >
          {WATCH_EVERY_HOURS.map((hours) => (
            <option key={hours} value={hours}>
              {hours} 時間ごと
            </option>
          ))}
        </select>
        <Button variant="ghost" size="sm" onClick={() => void onSave({ paused: !plan.paused })}>
          {plan.paused ? <Play /> : <Pause />}
          {plan.paused ? '再開する' : '止める'}
        </Button>
      </div>

      <div className="flex flex-wrap gap-2">
        <Button size="sm" disabled={working} onClick={() => void onRun()}>
          <Zap />
          今すぐ見る
        </Button>
        <Button variant="outline" size="sm" disabled={working} onClick={() => void onFind()}>
          <Search />
          ページを探し直す
        </Button>
        <Button variant="outline" size="sm" onClick={onEdit}>
          <Pencil />
          直す
        </Button>
      </div>
    </div>
  )
}

function WatchEditor({
  plan,
  onCancel,
  onSave,
}: {
  plan: WatchPlan
  onCancel: () => void
  onSave: (patch: WatchPatch) => Promise<void>
}) {
  const [request, setRequest] = useState(plan.request)
  const [saving, setSaving] = useState(false)

  return (
    <div className="flex flex-col gap-2 border-t pt-2">
      <label className="text-muted-foreground text-[11px]" htmlFor="watch-request">
        見張ってほしいこと（変えると見に行くページを探し直す）
      </label>
      <Textarea id="watch-request" rows={3} maxLength={400} value={request} onChange={(event) => setRequest(event.target.value)} />
      <div className="flex justify-end gap-2">
        <Button variant="ghost" size="sm" onClick={onCancel}>
          やめる
        </Button>
        <Button
          size="sm"
          disabled={saving || !request.trim()}
          onClick={async () => {
            setSaving(true)
            await onSave({ request })
            setSaving(false)
          }}
        >
          保存する
        </Button>
      </div>
    </div>
  )
}
