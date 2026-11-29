import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import {
  BookOpen,
  ChevronLeft,
  Compass,
  Loader2,
  MessageSquare,
  Plus,
  RefreshCw,
  ThumbsDown,
  ThumbsUp,
  Trash2,
  Undo2,
} from 'lucide-react'
import type {
  NewsCard,
  NewsFeed,
  NewsInterest,
  NewsInterests,
  NewsOverview,
  NewsReaction,
  NewsRevision,
  NewsSettings,
  NewsShelf,
} from '../../shared/types'
import { NEWS_CATALOG, type CatalogFeed } from '@/lib/news-catalog'
import { newsBookHref, useSpace } from '@/lib/space'
import { useDocumentTitle } from '@/lib/title'
import { cn } from '@/lib/utils'
import { SpaceHeaderSlot } from '@/components/SpaceHeader'
import { Button, buttonVariants } from '@/components/ui/button'
import { Input } from '@/components/ui/input'

const DAY = new Intl.DateTimeFormat('ja-JP', { month: 'numeric', day: 'numeric', weekday: 'short' })
const TIME = new Intl.DateTimeFormat('ja-JP', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })

/** 棚の日付は端末の時刻ではなく、サーバーが決めた YYYY-MM-DD。昼に置いて日付ずれを避ける。 */
function dayLabel(date: string): string {
  return DAY.format(new Date(`${date}T12:00:00`))
}

function timeLabel(at: string | null): string {
  return at ? TIME.format(new Date(at)) : ''
}

/** 棚が作り終わるのを見に行く間隔。 */
const POLL_MS = 5000

/**
 * 朝のニュースのまとめ。棚（その日のカード）と帳面（関心の一覧）を同じ画面で出し分ける。
 * 共有スペースには無いので、経路だけ同じにして中身は出さない。
 */
export default function NewsPage() {
  const space = useSpace()
  const { pathname } = useLocation()
  const onBook = pathname.endsWith('/news/interests')
  useDocumentTitle(onBook ? '関心の帳面' : 'ニュース')

  if (!space.news) {
    return (
      <main className="flex flex-1 items-center justify-center p-8">
        <p className="text-muted-foreground text-sm">共有スペースに朝のまとめは無いよ</p>
      </main>
    )
  }

  return (
    <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col gap-4 px-3 py-3">
      {onBook ? <BookView /> : <ShelfView />}
    </main>
  )
}

function ShelfView() {
  const space = useSpace()
  const navigate = useNavigate()
  const [overview, setOverview] = useState<NewsOverview | null>(null)
  const [shelf, setShelf] = useState<NewsShelf | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [talking, setTalking] = useState<string | null>(null)

  const load = useCallback(async () => {
    const doc = await space.api.getNews()
    setOverview(doc)
    setShelf(doc.shelf)
    return doc
  }, [space])

  useEffect(() => {
    space.confirm()
    load().catch((cause: Error) => setError(cause.message))
  }, [space, load])

  // 今日の棚を初めて開いた印。開いていない日のカードは、日曜の直しで外れとして数えない。
  useEffect(() => {
    if (!overview?.shelf || overview.shelf.date !== overview.today || overview.shelf.viewedAt) return
    space.api.markNewsViewed(overview.shelf.date).catch(() => {})
  }, [space, overview])

  // 作っている間は、終わるまで見に行く。
  const building = overview?.building ?? false
  useEffect(() => {
    if (!building) return
    const timer = setInterval(() => {
      load().catch(() => {})
    }, POLL_MS)
    return () => clearInterval(timer)
  }, [building, load])

  async function build() {
    setError(null)
    try {
      await space.api.buildNews()
      await load()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '頼めませんでした')
    }
  }

  async function pickDate(date: string) {
    setError(null)
    try {
      setShelf(await space.api.getNewsShelf(date))
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '読めませんでした')
    }
  }

  function patchCard(updated: NewsCard) {
    setShelf((current) =>
      current ? { ...current, cards: current.cards.map((card) => (card.id === updated.id ? updated : card)) } : current,
    )
  }

  async function react(card: NewsCard, reaction: NewsReaction) {
    if (!shelf) return
    const next = card.reaction === reaction ? null : reaction
    // 押した瞬間に変える。サーバーを待つと、押しても何も起きんように見える。
    const optimistic = { ...card }
    if (next) optimistic.reaction = next
    else delete optimistic.reaction
    patchCard(optimistic)
    try {
      patchCard(await space.api.reactNews(shelf.date, card.id, next))
    } catch (cause) {
      patchCard(card)
      setError(cause instanceof Error ? cause.message : '残せませんでした')
    }
  }

  function opened(card: NewsCard) {
    if (!shelf || card.openedAt) return
    patchCard({ ...card, openedAt: new Date().toISOString() })
    space.api.markNewsOpened(shelf.date, card.id).catch(() => {})
  }

  async function talk(card: NewsCard) {
    if (!shelf) return
    setTalking(card.id)
    try {
      const { topic } = await space.api.talkNews(shelf.date, card.id)
      navigate(space.href(topic))
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '会話を始められませんでした')
      setTalking(null)
    }
  }

  const groups = useMemo(() => {
    const out: { name: string; cards: NewsCard[] }[] = []
    for (const card of shelf?.cards ?? []) {
      const last = out.find((group) => group.name === card.group)
      if (last) last.cards.push(card)
      else out.push({ name: card.group, cards: [card] })
    }
    return out
  }, [shelf])

  // ジャンルのタブ。null は「すべて」。日付を替えて無くなったジャンルは「すべて」に戻す。
  const [genre, setGenre] = useState<string | null>(null)
  const current = genre !== null && groups.some((group) => group.name === genre) ? genre : null
  const shown = current === null ? groups : groups.filter((group) => group.name === current)

  const isToday = shelf !== null && shelf.date === overview?.today

  return (
    <>
      <SpaceHeaderSlot>
        <div className="flex min-w-0 flex-1 items-center justify-between gap-2">
          <div className="min-w-0">
            <h1 className="truncate text-base font-semibold">ニュース</h1>
            <p className="text-muted-foreground truncate text-xs">
              {shelf ? `${dayLabel(shelf.date)}${isToday ? '（今日）' : ''}の棚` : '会話から好みを見立てて、毎朝届けるよ'}
            </p>
          </div>
          <Link
            to={newsBookHref(space.home)}
            className={buttonVariants({ variant: 'ghost', size: 'sm' })}
            aria-label="関心の帳面へ"
          >
            <BookOpen />
            帳面
          </Link>
        </div>
      </SpaceHeaderSlot>

      {error && <p className="text-destructive text-sm">{error}</p>}
      {!error && overview === null && <p className="text-muted-foreground text-sm">読み込み中…</p>}

      {overview && <SettingsRow overview={overview} onSaved={(settings) => setOverview({ ...overview, settings })} />}

      {overview && (
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="outline" size="sm" onClick={build} disabled={building}>
            {building ? <Loader2 className="animate-spin" /> : <RefreshCw />}
            {building ? '作っとるよ（数分かかる）' : '今日の棚を作り直す'}
          </Button>
          {overview.dates.length > 1 && (
            <select
              aria-label="棚の日付"
              value={shelf?.date ?? ''}
              onChange={(event) => void pickDate(event.target.value)}
              className="bg-background rounded-md border px-1.5 py-1 text-xs tabular-nums"
            >
              {overview.dates.map((date) => (
                <option key={date} value={date}>
                  {dayLabel(date)}
                </option>
              ))}
            </select>
          )}
        </div>
      )}

      {overview && !shelf && !building && (
        <p className="text-muted-foreground py-10 text-center text-sm leading-relaxed">
          まだ棚が無いよ。
          <br />
          「今日の棚を作り直す」で、いまの会話から作ってみて。
        </p>
      )}

      {groups.length > 1 && (
        <div
          role="tablist"
          aria-label="ジャンル"
          // スマホは指で横に送るので、中身に重なるスクロールバーは隠す。広い画面は折り返して全部見せる。
          className="-mx-3 flex gap-1.5 overflow-x-auto px-3 [scrollbar-width:none] sm:mx-0 sm:flex-wrap sm:overflow-visible sm:px-0 [&::-webkit-scrollbar]:hidden"
        >
          {[{ name: null, count: shelf?.cards.length ?? 0 }, ...groups.map((group) => ({ name: group.name, count: group.cards.length }))].map(
            (tab) => (
              <button
                key={tab.name ?? ''}
                type="button"
                role="tab"
                aria-selected={current === tab.name}
                onClick={() => setGenre(tab.name)}
                className={cn(
                  'shrink-0 rounded-full border px-3 py-1 text-xs whitespace-nowrap transition-colors',
                  current === tab.name ? 'bg-primary text-primary-foreground border-primary' : 'bg-card text-muted-foreground hover:text-foreground',
                )}
              >
                {tab.name ?? 'すべて'}
                <span className="ml-1 tabular-nums opacity-70">{tab.count}</span>
              </button>
            ),
          )}
        </div>
      )}

      {shown.map((group) => (
        <section key={group.name} className="flex flex-col gap-2">
          {current === null && <h2 className="text-muted-foreground px-1 text-xs font-medium">{group.name}</h2>}
          <ul className="flex flex-col gap-2">
            {group.cards.map((card) => (
              <li key={card.id}>
                <Card
                  card={card}
                  talking={talking === card.id}
                  onReact={(reaction) => void react(card, reaction)}
                  onOpen={() => opened(card)}
                  onTalk={() => void talk(card)}
                />
              </li>
            ))}
          </ul>
        </section>
      ))}
    </>
  )
}

function SettingsRow({ overview, onSaved }: { overview: NewsOverview; onSaved: (settings: NewsSettings) => void }) {
  const space = useSpace()
  const [saving, setSaving] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)

  async function save(settings: NewsSettings) {
    setSaving(true)
    setNotice(null)
    try {
      onSaved(await space.api.saveNewsSettings(settings))
    } catch (cause) {
      setNotice(cause instanceof Error ? cause.message : '保存できませんでした')
    } finally {
      setSaving(false)
    }
  }

  const { settings } = overview
  return (
    <div className="bg-card flex flex-col gap-1.5 rounded-xl border px-3.5 py-2.5 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <label className="flex items-center gap-2">
          <input
            type="checkbox"
            checked={settings.enabled}
            disabled={saving}
            onChange={(event) => void save({ ...settings, enabled: event.target.checked })}
            className="accent-primary size-4"
          />
          毎朝届ける
        </label>
        <select
          aria-label="届ける時刻"
          value={settings.hour}
          disabled={saving}
          onChange={(event) => void save({ ...settings, hour: Number(event.target.value) })}
          className="bg-background rounded-md border px-1.5 py-1 text-xs tabular-nums"
        >
          {[5, 6, 7, 8, 9, 10, 11].map((hour) => (
            <option key={hour} value={hour}>
              {hour}:00
            </option>
          ))}
        </select>
      </div>
      {settings.enabled && !overview.hasDevice && (
        <p className="text-muted-foreground text-xs">Android アプリを入れた端末が無いと、届かんし棚も作らんよ</p>
      )}
      {notice && <p className="text-destructive text-xs">{notice}</p>}
    </div>
  )
}

function Card({
  card,
  talking,
  onReact,
  onOpen,
  onTalk,
}: {
  card: NewsCard
  talking: boolean
  onReact: (reaction: NewsReaction) => void
  onOpen: () => void
  onTalk: () => void
}) {
  // 媒体によっては直リンクの画像を弾く。出なかったら枠ごと畳む。
  const [imageFailed, setImageFailed] = useState(false)
  return (
    <article
      className={cn('bg-card flex flex-col gap-1.5 overflow-hidden rounded-xl border px-3.5 py-3', card.reaction === 'less' && 'opacity-60')}
    >
      {card.image && !imageFailed && (
        <a href={card.url} target="_blank" rel="noopener noreferrer" onClick={onOpen} tabIndex={-1} aria-hidden className="-mx-3.5 -mt-3 mb-1">
          <img
            src={card.image}
            alt=""
            loading="lazy"
            referrerPolicy="no-referrer"
            onError={() => setImageFailed(true)}
            className="bg-muted aspect-[1.91/1] w-full object-cover"
          />
        </a>
      )}
      <div className="text-muted-foreground flex items-center justify-between gap-2 text-xs">
        <span className="flex min-w-0 items-center gap-1">
          {card.explore && <Compass className="text-primary size-3 shrink-0" aria-label="探り" />}
          <span className="truncate">{card.source}</span>
        </span>
        <span className="shrink-0 tabular-nums">{timeLabel(card.publishedAt)}</span>
      </div>
      <a
        href={card.url}
        target="_blank"
        rel="noopener noreferrer"
        onClick={onOpen}
        className={cn('text-sm leading-relaxed font-medium hover:underline', card.openedAt && 'text-muted-foreground')}
      >
        {card.title}
      </a>
      {card.excerpt && <p className="text-muted-foreground line-clamp-3 text-xs leading-relaxed">{card.excerpt}</p>}
      <div className="flex items-center gap-1 pt-0.5">
        <Button
          variant="ghost"
          size="xs"
          onClick={() => onReact('more')}
          aria-pressed={card.reaction === 'more'}
          className={cn(card.reaction === 'more' && 'bg-primary/15 text-primary hover:bg-primary/20 hover:text-primary')}
        >
          <ThumbsUp className={cn(card.reaction === 'more' && 'fill-current')} />
          もっと
        </Button>
        <Button
          variant="ghost"
          size="xs"
          onClick={() => onReact('less')}
          aria-pressed={card.reaction === 'less'}
          className={cn(card.reaction === 'less' && 'bg-muted text-foreground')}
        >
          <ThumbsDown className={cn(card.reaction === 'less' && 'fill-current')} />
          もういい
        </Button>
        <Button variant="ghost" size="xs" className="ml-auto" onClick={onTalk} disabled={talking}>
          {talking ? <Loader2 className="animate-spin" /> : <MessageSquare />}
          {card.talkedTopic ? '会話へ' : 'この話をする'}
        </Button>
      </div>
      {card.reaction && (
        <p className="text-muted-foreground px-1 text-xs" role="status">
          {card.reaction === 'more' ? 'この手の話を増やすよ（日曜に反映）' : 'この手の話は減らすよ（日曜に反映）'}
        </p>
      )}
    </article>
  )
}

// --- 関心の帳面 ---

function newId(): string {
  return crypto.randomUUID().slice(0, 8)
}

const KIND_LABEL: Record<NewsRevision['kind'], string> = { add: '足した', update: '直した', remove: '消した' }

function describeRevision(revision: NewsRevision): string {
  const name = revision.after?.name ?? revision.before?.name ?? ''
  if (revision.kind !== 'update' || !revision.before || !revision.after) return `${name}を${KIND_LABEL[revision.kind]}`
  const parts: string[] = []
  if (revision.before.weight !== revision.after.weight) parts.push(`重み ${revision.before.weight} → ${revision.after.weight}`)
  if (revision.before.trial !== revision.after.trial) parts.push(revision.after.trial ? '様子見に戻した' : '様子見を外した')
  if (revision.before.queries.join() !== revision.after.queries.join()) parts.push(`検索語を ${revision.after.queries.join(' / ')} に`)
  return `${name}: ${parts.join('、') || '直した'}`
}

/** 重みの順の並び。打っている途中で並びが動かないよう、読み込みと保存のときだけ並べ直す。 */
function orderOf(book: NewsInterests): string[] {
  return [...book.interests].sort((a, b) => b.weight - a.weight).map((item) => item.id)
}

function BookView() {
  const space = useSpace()
  const [book, setBook] = useState<NewsInterests | null>(null)
  const [order, setOrder] = useState<string[]>([])
  const [revisions, setRevisions] = useState<NewsRevision[]>([])
  const [dirty, setDirty] = useState(false)
  const [saving, setSaving] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)
  const [feedDraft, setFeedDraft] = useState({ name: '', url: '' })

  useEffect(() => {
    space.api
      .getNewsBook()
      .then((doc) => {
        setBook(doc.book)
        setOrder(orderOf(doc.book))
        setRevisions(doc.revisions)
      })
      .catch((cause: Error) => setNotice(cause.message))
  }, [space])

  function edit(next: NewsInterests) {
    setBook(next)
    setDirty(true)
  }

  function editInterest(id: string, patch: Partial<NewsInterest>) {
    if (!book) return
    edit({ ...book, interests: book.interests.map((item) => (item.id === id ? { ...item, ...patch } : item)) })
  }

  function addInterest() {
    if (!book) return
    const interest: NewsInterest = {
      id: newId(),
      name: '',
      queries: [],
      weight: 0.5,
      trial: false,
      origin: '手で足した',
      addedAt: new Date().toISOString(),
    }
    edit({ ...book, interests: [interest, ...book.interests] })
    setOrder([interest.id, ...order])
  }

  function addCatalogFeed(item: CatalogFeed) {
    if (!book || book.feeds.some((feed) => feed.url === item.url)) return
    edit({ ...book, feeds: [...book.feeds, { id: newId(), name: item.name, url: item.url }] })
  }

  function addFeed() {
    if (!book || !feedDraft.url.trim()) return
    const feed: NewsFeed = { id: newId(), name: feedDraft.name.trim(), url: feedDraft.url.trim() }
    edit({ ...book, feeds: [...book.feeds, feed] })
    setFeedDraft({ name: '', url: '' })
  }

  async function save() {
    if (!book) return
    setSaving(true)
    setNotice(null)
    try {
      const doc = await space.api.saveNewsBook(book)
      setBook(doc.book)
      setOrder(orderOf(doc.book))
      setRevisions(doc.revisions)
      setDirty(false)
    } catch (cause) {
      setNotice(cause instanceof Error ? cause.message : '保存できませんでした')
    } finally {
      setSaving(false)
    }
  }

  async function revert(id: string) {
    setNotice(null)
    try {
      const doc = await space.api.revertNewsRevision(id)
      setBook(doc.book)
      setOrder(orderOf(doc.book))
      setRevisions(doc.revisions)
      setDirty(false)
    } catch (cause) {
      setNotice(cause instanceof Error ? cause.message : '戻せませんでした')
    }
  }

  const byId = new Map(book?.interests.map((item) => [item.id, item]))

  return (
    <>
      <SpaceHeaderSlot>
        <div className="flex min-w-0 flex-1 items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-1">
            <Link to={space.news!} aria-label="棚へ" className={buttonVariants({ variant: 'ghost', size: 'icon-sm' })}>
              <ChevronLeft className="size-4" />
            </Link>
            <h1 className="truncate text-base font-semibold">関心の帳面</h1>
          </div>
          <Button size="sm" onClick={save} disabled={!dirty || saving}>
            {saving && <Loader2 className="animate-spin" />}
            保存
          </Button>
        </div>
      </SpaceHeaderSlot>

      <p className="text-muted-foreground text-xs leading-relaxed">
        毎朝、重みの高い関心から順にニュースを引くよ。日曜に、一週間の反応を見て AI が直す。直した中身は下に残るで、戻せるよ。
      </p>

      {notice && <p className="text-destructive text-sm">{notice}</p>}
      {!notice && book === null && <p className="text-muted-foreground text-sm">読み込み中…</p>}

      {book && (
        <section className="flex flex-col gap-2">
          <div className="flex items-center justify-between px-1">
            <h2 className="text-muted-foreground text-xs font-medium">関心 {book.interests.length}</h2>
            <Button variant="ghost" size="xs" onClick={addInterest}>
              <Plus />
              足す
            </Button>
          </div>
          {book.interests.length === 0 && (
            <p className="text-muted-foreground px-1 text-xs">まだ空だよ。最初の棚を作るときに、会話から見立てて埋めるよ。</p>
          )}
          <ul className="flex flex-col gap-2">
            {order.map((id) => {
              const interest = byId.get(id)
              if (!interest) return null
              return (
                <li key={interest.id} className="bg-card flex flex-col gap-1.5 rounded-xl border px-3 py-2.5">
                  <div className="flex items-center gap-2">
                    <Input
                      value={interest.name}
                      placeholder="関心の名前"
                      aria-label="関心の名前"
                      onChange={(event) => editInterest(interest.id, { name: event.target.value })}
                      className="h-7 flex-1 text-sm"
                    />
                    <Button
                      variant="ghost"
                      size="icon-xs"
                      aria-label="消す"
                      onClick={() => edit({ ...book, interests: book.interests.filter((row) => row.id !== interest.id) })}
                    >
                      <Trash2 />
                    </Button>
                  </div>
                  <Input
                    value={interest.queries.join('、')}
                    placeholder="検索語（、で区切る）"
                    aria-label="検索語"
                    onChange={(event) =>
                      editInterest(interest.id, {
                        queries: event.target.value.split(/[、,]/).map((query) => query.trim()),
                      })
                    }
                    className="h-7 text-xs"
                  />
                  <div className="text-muted-foreground flex items-center gap-2 text-xs">
                    <input
                      type="range"
                      min={0}
                      max={1}
                      step={0.05}
                      value={interest.weight}
                      aria-label="重み"
                      onChange={(event) => editInterest(interest.id, { weight: Number(event.target.value) })}
                      className="accent-primary flex-1"
                    />
                    <span className="w-8 text-right tabular-nums">{interest.weight.toFixed(2)}</span>
                    <label className="flex items-center gap-1">
                      <input
                        type="checkbox"
                        checked={interest.trial}
                        onChange={(event) => editInterest(interest.id, { trial: event.target.checked })}
                        className="accent-primary size-3.5"
                      />
                      様子見
                    </label>
                  </div>
                  {interest.origin && <p className="text-muted-foreground text-[11px]">{interest.origin}</p>}
                </li>
              )
            })}
          </ul>
        </section>
      )}

      {book && (
        <section className="flex flex-col gap-2">
          <h2 className="text-muted-foreground px-1 text-xs font-medium">RSS {book.feeds.length}</h2>
          <p className="text-muted-foreground px-1 text-xs">検索ではなく、新しい記事を丸ごと候補にする。好きな媒体を足してね。</p>
          <ul className="flex flex-col gap-1.5">
            {book.feeds.map((feed) => (
              <li key={feed.id} className="bg-card flex items-center gap-2 rounded-xl border px-3 py-2 text-sm">
                <div className="min-w-0 flex-1">
                  <p className="truncate">{feed.name || feed.url}</p>
                  <p className="text-muted-foreground truncate text-xs">{feed.url}</p>
                </div>
                <Button
                  variant="ghost"
                  size="icon-xs"
                  aria-label="消す"
                  onClick={() => edit({ ...book, feeds: book.feeds.filter((row) => row.id !== feed.id) })}
                >
                  <Trash2 />
                </Button>
              </li>
            ))}
          </ul>
          <div className="flex flex-col gap-1.5 sm:flex-row">
            <Input
              value={feedDraft.name}
              placeholder="名前（省ける）"
              aria-label="RSS の名前"
              onChange={(event) => setFeedDraft({ ...feedDraft, name: event.target.value })}
              className="h-8 text-sm sm:w-40"
            />
            <Input
              value={feedDraft.url}
              placeholder="https://…/rss"
              aria-label="RSS の URL"
              inputMode="url"
              onChange={(event) => setFeedDraft({ ...feedDraft, url: event.target.value })}
              className="h-8 flex-1 text-sm"
            />
            <Button variant="outline" size="default" onClick={addFeed} disabled={!feedDraft.url.trim()}>
              <Plus />
              足す
            </Button>
          </div>
          <details className="group">
            <summary className="text-muted-foreground cursor-pointer px-1 py-1 text-xs">おすすめから足す</summary>
            <div className="flex flex-col gap-3 pt-1">
              <p className="text-muted-foreground px-1 text-xs">
                「Google 経由」は公式の RSS が無いところ。記事は Google を通って開き、画像は出んよ。
              </p>
              {NEWS_CATALOG.map((group) => (
                <div key={group.name} className="flex flex-col gap-1">
                  <h3 className="text-muted-foreground px-1 text-xs">{group.name}</h3>
                  <ul className="flex flex-col gap-1">
                    {group.feeds.map((item) => {
                      const added = book.feeds.some((feed) => feed.url === item.url)
                      return (
                        <li key={item.url} className="flex items-center gap-2 rounded-lg border px-3 py-1.5 text-sm">
                          <span className="min-w-0 flex-1 truncate">{item.name}</span>
                          <Button
                            variant={added ? 'ghost' : 'outline'}
                            size="xs"
                            disabled={added}
                            onClick={() => addCatalogFeed(item)}
                          >
                            {added ? '足した' : <><Plus />足す</>}
                          </Button>
                        </li>
                      )
                    })}
                  </ul>
                </div>
              ))}
            </div>
          </details>
        </section>
      )}

      {revisions.length > 0 && (
        <section className="flex flex-col gap-2 pb-6">
          <h2 className="text-muted-foreground px-1 text-xs font-medium">AI の直し</h2>
          <ul className="flex flex-col gap-1.5">
            {revisions.map((revision) => (
              <li
                key={revision.id}
                className={cn('flex items-start gap-2 rounded-xl border px-3 py-2 text-xs', revision.revertedAt && 'opacity-60')}
              >
                <div className="min-w-0 flex-1">
                  <p className="text-sm">{describeRevision(revision)}</p>
                  <p className="text-muted-foreground">
                    {timeLabel(revision.at)}
                    {revision.reason && ` · ${revision.reason}`}
                  </p>
                </div>
                {revision.revertedAt ? (
                  <span className="text-muted-foreground shrink-0 py-1">戻した</span>
                ) : (
                  <Button variant="ghost" size="xs" onClick={() => void revert(revision.id)} disabled={dirty}>
                    <Undo2 />
                    戻す
                  </Button>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}
    </>
  )
}
