import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { ChevronDown, ChevronUp, Loader2, Pencil, Plus, RefreshCw, Trash2 } from 'lucide-react'
import {
  WATCH_EVERY_HOURS,
  type WatchHit,
  type WatchItem,
  type WatchOverview,
  type WatchView,
} from '../../shared/types'
import type { WatchInput } from '@/lib/api'
import { useSpace } from '@/lib/space'
import { useDocumentTitle } from '@/lib/title'
import { SpaceHeaderSlot } from '@/components/SpaceHeader'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'

const TIME = new Intl.DateTimeFormat('ja-JP', { month: 'numeric', day: 'numeric', weekday: 'short', hour: '2-digit', minute: '2-digit' })

function timeLabel(at: string | null): string {
  return at ? TIME.format(new Date(at)) : ''
}

function yen(value: number): string {
  return `${value.toLocaleString('ja-JP')}円`
}

function hostOf(url: string): string {
  try {
    return new URL(url).hostname
  } catch {
    return url
  }
}

/** 見ている最中の見張りがあれば、終わるまで見に行く間隔。 */
const POLL_MS = 5000

const EMPTY_INPUT: WatchInput = { name: '', url: '', condition: '', everyHours: 12, enabled: true }

/**
 * 見張り。ページを決まった間隔で見に行き、本人の言葉で書いた条件に合う変化があれば知らせる。
 * 共有スペースには無いので、経路だけ同じにして中身は出さない。
 */
export default function WatchPage() {
  const space = useSpace()
  useDocumentTitle('見張り')

  if (!space.watch) {
    return (
      <main className="flex flex-1 items-center justify-center p-8">
        <p className="text-muted-foreground text-sm">共有スペースに見張りは無いよ</p>
      </main>
    )
  }

  return (
    <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col gap-4 px-3 py-3">
      <WatchView />
    </main>
  )
}

function WatchView() {
  const space = useSpace()
  const [overview, setOverview] = useState<WatchOverview | null>(null)
  const [error, setError] = useState<string | null>(null)
  /** 開いとるフォーム。'new' は足す、id はその見張りを直す。 */
  const [editing, setEditing] = useState<string | null>(null)

  const load = useCallback(async () => {
    const doc = await space.api.getWatches()
    setOverview(doc)
    return doc
  }, [space])

  useEffect(() => {
    space.confirm()
    load().catch((cause: Error) => setError(cause.message))
  }, [space, load])

  const checking = overview?.watches.some((row) => row.checking) ?? false
  useEffect(() => {
    if (!checking) return
    const timer = setInterval(() => {
      load().catch(() => {})
    }, POLL_MS)
    return () => clearInterval(timer)
  }, [checking, load])

  async function act(run: () => Promise<unknown>, fallback: string) {
    setError(null)
    try {
      await run()
      await load()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : fallback)
    }
  }

  async function save(id: string | null, input: WatchInput) {
    if (id) await space.api.saveWatch(id, input)
    else await space.api.addWatch(input)
    setEditing(null)
    await load()
  }

  return (
    <>
      <SpaceHeaderSlot>
        <div className="flex min-w-0 flex-1 items-center justify-between gap-2">
          <div className="min-w-0">
            <h1 className="truncate text-base font-semibold">見張り</h1>
            <p className="text-muted-foreground truncate text-xs">ページを見張って、条件に合う変化を知らせるよ</p>
          </div>
          {editing !== 'new' && (
            <Button variant="ghost" size="sm" onClick={() => setEditing('new')}>
              <Plus />
              足す
            </Button>
          )}
        </div>
      </SpaceHeaderSlot>

      {error && <p className="text-destructive text-sm">{error}</p>}
      {!error && overview === null && <p className="text-muted-foreground text-sm">読み込み中…</p>}

      {overview && !overview.hasDevice && (
        <p className="text-muted-foreground bg-card rounded-xl border px-3.5 py-2.5 text-xs leading-relaxed">
          この人の端末に Android のアプリが入っとらんで、通知は届かんよ。見つけたものはこの画面に残る。
        </p>
      )}

      {editing === 'new' && <WatchForm initial={EMPTY_INPUT} onCancel={() => setEditing(null)} onSave={(input) => save(null, input)} />}

      {overview && overview.watches.length === 0 && editing !== 'new' && (
        <p className="text-muted-foreground py-10 text-center text-sm leading-relaxed">
          まだ見張りが無いよ。
          <br />
          「足す」から、見たいページの URL と知らせてほしいことを書いてみて。
        </p>
      )}

      {overview && overview.watches.length > 0 && (
        <ul className="flex flex-col gap-2">
          {overview.watches.map((row) =>
            editing === row.id ? (
              <li key={row.id}>
                <WatchForm initial={row} onCancel={() => setEditing(null)} onSave={(input) => save(row.id, input)} />
              </li>
            ) : (
              <li key={row.id}>
                <WatchCard
                  watch={row}
                  onEdit={() => setEditing(row.id)}
                  onCheck={() => void act(() => space.api.checkWatch(row.id), '頼めませんでした')}
                  onToggle={(enabled) => void act(() => space.api.saveWatch(row.id, { ...row, enabled }), '保存できませんでした')}
                  onDelete={() => {
                    if (!window.confirm(`「${row.name}」の見張りをやめる？（知らせた記録は残るよ）`)) return
                    void act(() => space.api.deleteWatch(row.id), '消せませんでした')
                  }}
                />
              </li>
            ),
          )}
        </ul>
      )}

      {overview && overview.hits.length > 0 && (
        <section className="flex flex-col gap-2">
          <h2 className="text-muted-foreground px-1 text-xs font-medium">知らせたもの</h2>
          <ul className="flex flex-col gap-2">
            {overview.hits.map((hit) => (
              <li key={hit.id}>
                <HitCard hit={hit} />
              </li>
            ))}
          </ul>
        </section>
      )}
    </>
  )
}

function WatchForm({
  initial,
  onSave,
  onCancel,
}: {
  initial: WatchInput
  onSave: (input: WatchInput) => Promise<void>
  onCancel: () => void
}) {
  const [input, setInput] = useState<WatchInput>({
    name: initial.name,
    url: initial.url,
    condition: initial.condition,
    everyHours: initial.everyHours,
    enabled: initial.enabled,
  })
  const [saving, setSaving] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)

  async function submit(event: FormEvent) {
    event.preventDefault()
    setSaving(true)
    setNotice(null)
    try {
      await onSave(input)
    } catch (cause) {
      setNotice(cause instanceof Error ? cause.message : '保存できませんでした')
      setSaving(false)
    }
  }

  return (
    <form onSubmit={(event) => void submit(event)} className="bg-card flex flex-col gap-3 rounded-xl border px-3.5 py-3 text-sm">
      <label className="flex flex-col gap-1">
        <span className="text-muted-foreground text-xs">名前</span>
        <Input value={input.name} maxLength={40} placeholder="年末の熱海" onChange={(event) => setInput({ ...input, name: event.target.value })} />
      </label>
      <label className="flex flex-col gap-1">
        <span className="text-muted-foreground text-xs">見るページの URL</span>
        <Input
          value={input.url}
          inputMode="url"
          placeholder="https://www.jalan.net/..."
          onChange={(event) => setInput({ ...input, url: event.target.value })}
        />
        <span className="text-muted-foreground text-xs leading-relaxed">
          じゃらんなら、地域・日付・人数を選んで検索した一覧の URL をそのまま貼ってね。宿ごとの値段を覚えて、値下がりや新しい宿を見つけるよ。
          ほかのサイトはページの本文の変わり目を見る。
        </span>
      </label>
      <label className="flex flex-col gap-1">
        <span className="text-muted-foreground text-xs">知らせてほしいこと</span>
        <Textarea
          value={input.condition}
          maxLength={400}
          rows={3}
          placeholder="2食付きで一人 2 万円以下、口コミ 4.3 以上のお得な宿があったら教えて"
          onChange={(event) => setInput({ ...input, condition: event.target.value })}
        />
      </label>
      <div className="flex flex-wrap items-center gap-3">
        <label className="flex items-center gap-2">
          <span className="text-muted-foreground text-xs">見る間隔</span>
          <select
            value={input.everyHours}
            onChange={(event) => setInput({ ...input, everyHours: Number(event.target.value) })}
            className="bg-background rounded-md border px-1.5 py-1 text-xs tabular-nums"
          >
            {WATCH_EVERY_HOURS.map((hours) => (
              <option key={hours} value={hours}>
                {hours} 時間ごと
              </option>
            ))}
          </select>
        </label>
        <span className="text-muted-foreground text-xs">夜（22〜7 時）は見ないよ</span>
      </div>
      {notice && <p className="text-destructive text-xs">{notice}</p>}
      <div className="flex justify-end gap-2">
        <Button type="button" variant="ghost" size="sm" onClick={onCancel} disabled={saving}>
          やめる
        </Button>
        <Button type="submit" size="sm" disabled={saving}>
          {saving && <Loader2 className="animate-spin" />}
          保存
        </Button>
      </div>
    </form>
  )
}

function WatchCard({
  watch,
  onEdit,
  onCheck,
  onToggle,
  onDelete,
}: {
  watch: WatchView
  onEdit: () => void
  onCheck: () => void
  onToggle: (enabled: boolean) => void
  onDelete: () => void
}) {
  const [open, setOpen] = useState(false)

  return (
    <div className="bg-card flex flex-col gap-2 rounded-xl border px-3.5 py-3 text-sm">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="truncate font-medium">{watch.name}</p>
          <a href={watch.url} target="_blank" rel="noreferrer" className="text-muted-foreground block truncate text-xs underline-offset-2 hover:underline">
            {watch.source} · {hostOf(watch.url)}
          </a>
        </div>
        <label className="flex shrink-0 items-center gap-1.5 text-xs">
          <input
            type="checkbox"
            checked={watch.enabled}
            onChange={(event) => onToggle(event.target.checked)}
            className="accent-primary size-4"
          />
          見張る
        </label>
      </div>
      <p className="text-muted-foreground text-xs leading-relaxed whitespace-pre-wrap">{watch.condition}</p>
      <p className="text-muted-foreground text-xs">
        {watch.everyHours} 時間ごと
        {watch.checkedAt ? ` · 最後に見た ${timeLabel(watch.checkedAt)}` : ' · まだ見とらん'}
        {watch.checkedAt && !watch.error && watch.itemCount > 0 && watch.source !== 'ページ' ? ` · ${watch.itemCount} 件` : ''}
      </p>
      {watch.error && <p className="text-destructive text-xs">{watch.error}</p>}
      <div className="flex flex-wrap items-center gap-1.5">
        <Button variant="outline" size="sm" onClick={onCheck} disabled={watch.checking}>
          {watch.checking ? <Loader2 className="animate-spin" /> : <RefreshCw />}
          {watch.checking ? '見とるよ' : '今すぐ見る'}
        </Button>
        {watch.itemCount > 0 && (
          <Button variant="ghost" size="sm" onClick={() => setOpen(!open)}>
            {open ? <ChevronUp /> : <ChevronDown />}
            読めた中身
          </Button>
        )}
        <span className="flex-1" />
        <Button variant="ghost" size="icon-sm" onClick={onEdit} aria-label="直す">
          <Pencil />
        </Button>
        <Button variant="ghost" size="icon-sm" onClick={onDelete} aria-label="消す">
          <Trash2 />
        </Button>
      </div>
      {open && <ItemList watchId={watch.id} checkedAt={watch.checkedAt} />}
    </div>
  )
}

/** いまページに載っとるもの。読み手がちゃんと読めとるかを本人が確かめる用。 */
function ItemList({ watchId, checkedAt }: { watchId: string; checkedAt: string | null }) {
  const space = useSpace()
  const [items, setItems] = useState<WatchItem[] | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    space.api
      .getWatch(watchId)
      .then((doc) => setItems(doc.items))
      .catch((cause: Error) => setError(cause.message))
  }, [space, watchId, checkedAt])

  if (error) return <p className="text-destructive text-xs">{error}</p>
  if (!items) return <p className="text-muted-foreground text-xs">読み込み中…</p>
  if (items.length === 1 && items[0]!.price === null) {
    return (
      <pre className="bg-muted text-muted-foreground max-h-64 overflow-auto rounded-md p-2 text-xs whitespace-pre-wrap">
        {items[0]!.detail}
      </pre>
    )
  }
  return (
    <ul className="divide-y border-t text-xs">
      {items.map((item) => (
        <li key={item.key} className="flex items-baseline justify-between gap-2 py-1.5">
          {item.url ? (
            <a href={item.url} target="_blank" rel="noreferrer" className="min-w-0 truncate underline-offset-2 hover:underline">
              {item.title}
            </a>
          ) : (
            <span className="min-w-0 truncate">{item.title}</span>
          )}
          <span className="text-muted-foreground shrink-0 tabular-nums">{item.price !== null ? yen(item.price) : ''}</span>
        </li>
      ))}
    </ul>
  )
}

function HitCard({ hit }: { hit: WatchHit }) {
  return (
    <div className="bg-card flex flex-col gap-2 rounded-xl border px-3.5 py-3 text-sm">
      <div className="flex items-baseline justify-between gap-2">
        <p className="min-w-0 font-medium">{hit.headline}</p>
        <span className="text-muted-foreground shrink-0 text-xs">{timeLabel(hit.at)}</span>
      </div>
      <p className="text-muted-foreground -mt-1 text-xs">{hit.watchName}</p>
      <ul className="flex flex-col gap-2">
        {hit.items.map((item) => (
          <li key={item.key} className="flex gap-2.5">
            {item.image && <img src={item.image} alt="" loading="lazy" className="size-14 shrink-0 rounded-md object-cover" />}
            <div className="min-w-0 flex-1">
              {item.url ? (
                <a href={item.url} target="_blank" rel="noreferrer" className="line-clamp-2 underline-offset-2 hover:underline">
                  {item.title}
                </a>
              ) : (
                <p className="line-clamp-2">{item.title}</p>
              )}
              {item.price !== null && (
                <p className="text-xs tabular-nums">
                  {item.previousPrice !== null && (
                    <span className="text-muted-foreground mr-1 line-through">{yen(item.previousPrice)}</span>
                  )}
                  {/* 書きぶりはページによって「45,320円/人」「1泊 大人2名 合計 15,800円～」と違うので、そのまま出す。 */}
                  <span className="font-medium">{item.priceLabel || yen(item.price)}</span>
                </p>
              )}
              {item.reason && <p className="text-muted-foreground text-xs leading-relaxed">{item.reason}</p>}
            </div>
          </li>
        ))}
      </ul>
    </div>
  )
}
