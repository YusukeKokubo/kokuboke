import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom'
import { ChevronDown, ChevronsDown, ChevronsUpDown, FileText, House, MessageSquarePlus, MoreHorizontal, Newspaper, NotebookPen, Radar, Tags, Trash2, UserRound } from 'lucide-react'
import type { Tag, Topic } from '../../shared/types'
import { topicLabel } from '@/lib/format'
import { familySpace, personalSpace, useSpace, type Space } from '@/lib/space'
import { Button } from '@/components/ui/button'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import {
  Sidebar,
  SidebarContent,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarFooter,
  SidebarMenu,
  SidebarMenuAction,
  SidebarMenuButton,
  SidebarMenuItem,
  useSidebar,
} from '@/components/ui/sidebar'

interface TopicsState {
  personal: Topic[] | null
  family: Topic[] | null
  /** 会話の横に絵文字を出すための、スペースごとのタグ一覧。 */
  personalTags: Tag[]
  familyTags: Tag[]
  error: string | null
  reload: () => void
}

const TopicsContext = createContext<TopicsState | null>(null)

export function useTopics(): TopicsState {
  const ctx = useContext(TopicsContext)
  if (!ctx) throw new Error('スペースの外で useTopics を呼んでいます')
  return ctx
}

export function TopicsProvider({ children }: { children: ReactNode }) {
  const space = useSpace()
  const user = space.owner ?? space.author ?? ''
  const personal = useMemo(() => (user ? personalSpace(user) : null), [user])
  const family = useMemo(() => (user ? familySpace(user) : null), [user])
  const [personalTopics, setPersonalTopics] = useState<Topic[] | null>(null)
  const [familyTopics, setFamilyTopics] = useState<Topic[] | null>(null)
  const [personalTags, setPersonalTags] = useState<Tag[]>([])
  const [familyTags, setFamilyTags] = useState<Tag[]>([])
  const [error, setError] = useState<string | null>(null)

  const reload = useCallback(() => {
    if (!personal || !family) return
    Promise.all([
      personal.api.listTopics(),
      family.api.listTopics(),
      personal.api.listTags(),
      family.api.listTags(),
    ])
      .then(([mine, shared, mineTags, sharedTags]) => {
        space.confirm()
        setPersonalTopics(mine)
        setFamilyTopics(shared)
        setPersonalTags(mineTags)
        setFamilyTags(sharedTags)
        setError(null)
      })
      .catch((cause: Error) => setError(cause.message))
  }, [personal, family, space])

  useEffect(reload, [reload])

  useEffect(() => {
    const onReturn = () => {
      if (document.visibilityState !== 'visible') return
      reload()
    }
    window.addEventListener('focus', onReturn)
    document.addEventListener('visibilitychange', onReturn)
    return () => {
      window.removeEventListener('focus', onReturn)
      document.removeEventListener('visibilitychange', onReturn)
    }
  }, [reload])

  return (
    <TopicsContext.Provider
      value={{ personal: personalTopics, family: familyTopics, personalTags, familyTags, error, reload }}
    >
      {children}
    </TopicsContext.Provider>
  )
}

// サイドバーに最初から描く会話の数。押すたびにこの数ずつ増える
const TOPICS_PAGE = 20

function atPath(pathname: string, href: string) {
  return pathname === href || pathname.startsWith(`${href}/`)
}

export function TopicSidebar() {
  const current = useSpace()
  const user = current.owner ?? current.author ?? ''
  const personal = useMemo(() => (user ? personalSpace(user) : null), [user])
  const family = useMemo(() => (user ? familySpace(user) : null), [user])
  const {
    personal: personalTopics,
    family: familyTopics,
    personalTags,
    familyTags,
    error,
    reload,
  } = useTopics()
  const [deleting, setDeleting] = useState<{ topic: Topic; space: Space } | null>(null)
  const [deleteBusy, setDeleteBusy] = useState(false)
  const [deleteError, setDeleteError] = useState<string | null>(null)
  const navigate = useNavigate()
  const { id } = useParams()
  const { isMobile } = useSidebar()
  // 見せるのは開いている画面の側のスペースだけ。下の切り替えはもう片方の入口へ移る
  const sections = [
    personal && {
      label: personal.title,
      note: '自分だけの会話',
      space: personal,
      topics: personalTopics,
      tags: personalTags,
    },
    family && { label: '家族', note: '家族みんなで見る', space: family, topics: familyTopics, tags: familyTags },
  ].filter((section) => !!section)
  const shown = sections.find((section) => section.space.kind === current.kind)

  async function confirmDelete() {
    if (!deleting || deleteBusy) return
    setDeleteBusy(true)
    setDeleteError(null)
    try {
      const { topic, space } = deleting
      await space.api.deleteTopic(topic.slug)
      setDeleting(null)
      if (current.docKey() === space.docKey() && id === topic.slug) {
        navigate(space.home, { replace: true })
      }
    } catch (cause) {
      setDeleteError(
        cause instanceof Error ? deleting.space.busyNotice(cause.message) : '削除できませんでした',
      )
    } finally {
      setDeleteBusy(false)
      reload()
    }
  }

  return (
    <>
      <Sidebar>
        <SidebarContent className="pt-[calc(0.5rem+var(--safe-top))]">
          {shown && (
            <SpaceSection
              key={shown.space.kind}
              label={shown.label}
              space={shown.space}
              topics={shown.topics}
              tags={shown.tags}
              error={error}
              onDelete={(topic) => {
                setDeleteError(null)
                setDeleting({ topic, space: shown.space })
              }}
            />
          )}
        </SidebarContent>
        {shown && (
          <SidebarFooter className="pb-[calc(0.5rem+var(--safe-bottom))]">
            <SidebarMenu>
              <SidebarMenuItem>
                <DropdownMenu>
                  <DropdownMenuTrigger
                    render={<SidebarMenuButton size="lg" className="data-popup-open:bg-sidebar-accent" />}
                  >
                    <SpaceBadge section={shown} />
                    <ChevronsUpDown className="ml-auto" />
                  </DropdownMenuTrigger>
                  <DropdownMenuContent
                    className="w-(--anchor-width) min-w-56"
                    side={isMobile ? 'top' : 'right'}
                    align="end"
                  >
                    <DropdownMenuGroup>
                      <DropdownMenuLabel>スペースを切り替える</DropdownMenuLabel>
                      <DropdownMenuRadioGroup
                        value={current.kind}
                        onValueChange={(kind: Space['kind']) => {
                          const next = sections.find((section) => section.space.kind === kind)
                          if (next) navigate(next.space.home)
                        }}
                      >
                        {sections.map((section) => (
                          <DropdownMenuRadioItem key={section.space.kind} value={section.space.kind}>
                            <SpaceBadge section={section} />
                          </DropdownMenuRadioItem>
                        ))}
                      </DropdownMenuRadioGroup>
                    </DropdownMenuGroup>
                  </DropdownMenuContent>
                </DropdownMenu>
              </SidebarMenuItem>
            </SidebarMenu>
          </SidebarFooter>
        )}
      </Sidebar>

      <Dialog
        open={deleting !== null}
        onOpenChange={(open) => {
          if (open || deleteBusy) return
          setDeleting(null)
          setDeleteError(null)
        }}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>会話を削除する</DialogTitle>
            <DialogDescription>
              {deleting ? `「${topicLabel(deleting.topic)}」を削除します。元に戻せません。` : ''}
            </DialogDescription>
          </DialogHeader>
          {deleteError && <p className="text-destructive text-sm">{deleteError}</p>}
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                setDeleting(null)
                setDeleteError(null)
              }}
              disabled={deleteBusy}
            >
              キャンセル
            </Button>
            <Button type="button" variant="destructive" onClick={() => void confirmDelete()} disabled={deleteBusy}>
              削除する
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  )
}

function SpaceBadge({ section }: { section: { label: string; note: string; space: Space } }) {
  const Icon = section.space.kind === 'family' ? House : UserRound
  return (
    <>
      <span className="bg-sidebar-primary text-sidebar-primary-foreground flex size-8 shrink-0 items-center justify-center rounded-lg">
        <Icon className="size-4" />
      </span>
      <span className="grid flex-1 text-left leading-tight">
        <span className="truncate font-medium">{section.label}</span>
        <span className="text-muted-foreground truncate text-xs">{section.note}</span>
      </span>
    </>
  )
}

// タグがまだ無い会話に出す印。本物のタグではなく、一覧で見分けるためだけのもの
const UNTAGGED = { tag: '未分類', emoji: '❓' }

// 一覧に無いタグ（消された直後など）は絵文字が分からないので出さない
function TagEmojis({ topic, emojiByTag }: { topic: Topic; emojiByTag: Map<string, string> }) {
  const emojis =
    topic.tags.length === 0
      ? [UNTAGGED]
      : topic.tags.flatMap((tag) => {
          const emoji = emojiByTag.get(tag)
          return emoji ? [{ tag, emoji }] : []
        })
  if (emojis.length === 0) return null
  return (
    <span className="flex shrink-0 gap-0.5" aria-label={`タグ: ${emojis.map((item) => item.tag).join('、')}`}>
      {emojis.map((item) => (
        <span key={item.tag} title={item.tag} aria-hidden>
          {item.emoji}
        </span>
      ))}
    </span>
  )
}

function SpaceSection({
  label,
  space,
  topics,
  tags,
  error,
  onDelete,
}: {
  label: string
  space: Space
  topics: Topic[] | null
  tags: Tag[]
  error: string | null
  onDelete: (topic: Topic) => void
}) {
  const { pathname } = useLocation()
  const { id } = useParams()
  const { isMobile, setOpenMobile } = useSidebar()
  const here = atPath(pathname, space.home)
  const [shown, setShown] = useState(TOPICS_PAGE)
  // 開いている会話が折り畳まれた側にあれば、そこまで見えるように広げる
  const visible = useMemo(() => {
    if (!topics) return []
    const at = here && id ? topics.findIndex((topic) => topic.slug === id) : -1
    const need = at >= 0 ? Math.ceil((at + 1) / TOPICS_PAGE) * TOPICS_PAGE : 0
    return topics.slice(0, Math.max(shown, need))
  }, [topics, shown, here, id])
  const hidden = (topics?.length ?? 0) - visible.length
  const emojiByTag = useMemo(() => new Map(tags.map((tag) => [tag.name, tag.emoji])), [tags])

  return (
    <SidebarGroup>
      <SidebarGroupLabel>{label}</SidebarGroupLabel>
      <SidebarGroupContent>
        <SidebarMenu>
          <SidebarMenuItem>
            <SidebarMenuButton
              isActive={pathname === space.home}
              render={<Link to={space.home} />}
              onClick={() => setOpenMobile(false)}
            >
              <MessageSquarePlus />
              新しい会話
            </SidebarMenuButton>
          </SidebarMenuItem>
          <SidebarMenuItem>
            <SidebarMenuButton
              isActive={atPath(pathname, space.tags)}
              render={<Link to={space.tags} />}
              onClick={() => setOpenMobile(false)}
            >
              <Tags />
              タグ
            </SidebarMenuButton>
          </SidebarMenuItem>
          {space.diary && (
            <SidebarMenuItem>
              <SidebarMenuButton
                isActive={atPath(pathname, space.diary)}
                render={<Link to={space.diary} />}
                onClick={() => setOpenMobile(false)}
              >
                <NotebookPen />
                日記
              </SidebarMenuButton>
            </SidebarMenuItem>
          )}
          {space.news && (
            <SidebarMenuItem>
              <SidebarMenuButton
                isActive={atPath(pathname, space.news)}
                render={<Link to={space.news} />}
                onClick={() => setOpenMobile(false)}
              >
                <Newspaper />
                ニュース
              </SidebarMenuButton>
            </SidebarMenuItem>
          )}
          {space.watch && (
            <SidebarMenuItem>
              <SidebarMenuButton
                isActive={atPath(pathname, space.watch)}
                render={<Link to={space.watch} />}
                onClick={() => setOpenMobile(false)}
              >
                <Radar />
                見張り
              </SidebarMenuButton>
            </SidebarMenuItem>
          )}
          <SidebarMenuItem>
            <SidebarMenuButton
              isActive={pathname === space.profile}
              render={<Link to={space.profile} />}
              onClick={() => setOpenMobile(false)}
            >
              <UserRound />
              プロフィール
            </SidebarMenuButton>
          </SidebarMenuItem>
          <SidebarMenuItem>
            <SidebarMenuButton
              isActive={pathname === space.agents}
              render={<Link to={space.agents} />}
              onClick={() => setOpenMobile(false)}
            >
              <FileText />
              AGENTS.md
            </SidebarMenuButton>
          </SidebarMenuItem>
        </SidebarMenu>

        <Collapsible defaultOpen className="group/collapsible">
          <SidebarGroupLabel render={<CollapsibleTrigger />} className='w-full'>
            会話
            <ChevronDown className="ml-auto transition-transform group-data-open/collapsible:rotate-180" />
          </SidebarGroupLabel>
          <CollapsibleContent>
            {error && <p className="text-destructive px-2 py-3 text-xs">{error}</p>}
            {topics === null && !error && (
              <p className="text-muted-foreground px-2 py-3 text-xs">読み込み中…</p>
            )}
            {topics?.length === 0 && (
              <p className="text-muted-foreground px-2 py-3 text-xs">まだ会話がないよ。</p>
            )}
            <SidebarMenu>
              {visible.map((topic) => (
                <SidebarMenuItem key={`${space.docKey()}:${topic.slug}`}>
                  <SidebarMenuButton
                    isActive={here && id === topic.slug}
                    render={<Link to={space.href(topic.slug)} />}
                    onClick={() => setOpenMobile(false)}
                  >
                    <TagEmojis topic={topic} emojiByTag={emojiByTag} />
                    <span className={topic.name ? 'truncate' : 'text-muted-foreground truncate'}>
                      {topicLabel(topic)}
                    </span>
                  </SidebarMenuButton>
                  <DropdownMenu>
                    <DropdownMenuTrigger render={<SidebarMenuAction showOnHover />}>
                      <MoreHorizontal />
                      <span className="sr-only">{topicLabel(topic)} の操作</span>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent
                      className="w-48"
                      side={isMobile ? 'bottom' : 'right'}
                      align={isMobile ? 'end' : 'start'}
                    >
                      <DropdownMenuGroup>
                        <DropdownMenuItem variant="destructive" onClick={() => onDelete(topic)}>
                          <Trash2 />
                          削除
                        </DropdownMenuItem>
                      </DropdownMenuGroup>
                    </DropdownMenuContent>
                  </DropdownMenu>
                </SidebarMenuItem>
              ))}
              {hidden > 0 && (
                <SidebarMenuItem>
                  <SidebarMenuButton
                    className="text-muted-foreground"
                    onClick={() => setShown(visible.length + TOPICS_PAGE)}
                  >
                    <ChevronsDown />
                    もっと見る（あと {hidden} 件）
                  </SidebarMenuButton>
                </SidebarMenuItem>
              )}
            </SidebarMenu>
          </CollapsibleContent>
        </Collapsible>
      </SidebarGroupContent>
    </SidebarGroup>
  )
}
