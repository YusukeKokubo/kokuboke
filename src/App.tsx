import { useEffect, useState, type FormEvent } from 'react'
import { Navigate, Route, Routes, useLocation, useNavigate, useSearchParams } from 'react-router-dom'
import { Capacitor } from '@capacitor/core'
import { api } from '@/lib/api'
import { onPushOpen } from '@/lib/push'
import { rememberUser, rememberedUser } from '@/lib/remember'
import { useDocumentTitle } from '@/lib/title'
import { FamilySpace, PersonalSpace } from '@/lib/space'
import { SpaceShell } from '@/components/SpaceHeader'
import TopicListPage from './pages/TopicListPage'
import ChatPage from './pages/ChatPage'
import TagsPage from './pages/TagsPage'
import { AgentsPage, OrganizePage, ProfilePage } from './pages/SpaceDocPage'
import AdminPage from './pages/AdminPage'
import DiaryPage from './pages/DiaryPage'
import NewsPage from './pages/NewsPage'
import WatchPage from './pages/WatchPage'
import DiagnosticPage from './pages/DiagnosticPage'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'

function safeNext(next: string | null): string | null {
  if (!next || !next.startsWith('/') || next.startsWith('//')) return null
  if (next.startsWith('/family') || next.startsWith('/user')) return next
  return null
}

/**
 * 通知を押した先へ飛ぶ。ただし入口（`/` と `/user`）にいる間は受け取らない。
 *
 * 閉じた状態から通知で起こすと、殻はまず `/` を開き、入口が覚えた名前の
 * 一覧へ振り分ける。その途中で飛ぶと、同じ描画の中で走る入口の `<Navigate>` に
 * 上書きされて一覧に着いてしまう。受け手を外しておけば行き先は push.ts が
 * 持っていて、振り分けが済んで入口を出たときに渡ってくる。
 */
function PushOpen() {
  const navigate = useNavigate()
  const { pathname } = useLocation()
  const atEntrance = pathname === '/' || pathname === '/user'
  useEffect(() => {
    if (atEntrance) return
    return onPushOpen((path) => navigate(path))
  }, [atEntrance, navigate])
  return null
}

export default function App() {
  return (
    <>
      <PushOpen />
      <Routes>
        <Route path="/" element={<Navigate to="/user" replace />} />
        <Route path="/user" element={<UserPicker />} />
        {/* 一覧・会話・タグ・文書は、どちらのスペースでも同じものを使う。 */}
        <Route path="/user/:user" element={<PersonalSpace />}>
          <Route element={<SpaceShell />}>
            <Route index element={<TopicListPage />} />
            <Route path="tags" element={<TagsPage />} />
            <Route path="tags/:tag" element={<TagsPage />} />
            <Route path="profile.md" element={<ProfilePage />} />
            <Route path="AGENTS.md" element={<AgentsPage />} />
            <Route path="organize.md" element={<OrganizePage />} />
            <Route path="diary" element={<DiaryPage />} />
            <Route path="diary/:date" element={<DiaryPage />} />
            <Route path="news" element={<NewsPage />} />
            <Route path="news/interests" element={<NewsPage />} />
            <Route path="watch" element={<WatchPage />} />
            <Route path=":id" element={<ChatPage />} />
          </Route>
        </Route>
        <Route path="/family" element={<FamilySpace />}>
          <Route element={<SpaceShell />}>
            <Route index element={<TopicListPage />} />
            <Route path="tags" element={<TagsPage />} />
            <Route path="tags/:tag" element={<TagsPage />} />
            <Route path="profile.md" element={<ProfilePage />} />
            <Route path="AGENTS.md" element={<AgentsPage />} />
            <Route path="organize.md" element={<OrganizePage />} />
            <Route path="diary" element={<DiaryPage />} />
            <Route path="diary/:date" element={<DiaryPage />} />
            <Route path="news" element={<NewsPage />} />
            <Route path="news/interests" element={<NewsPage />} />
            <Route path="watch" element={<WatchPage />} />
            <Route path=":id" element={<ChatPage />} />
          </Route>
        </Route>
        {/* 家族の誰の画面でもない。鍵は URL の ?key= で渡す。 */}
        <Route path="/admin" element={<AdminPage />} />
        <Route path="/diagnostic" element={<DiagnosticPage />} />
        <Route path="*" element={<NotFound />} />
      </Routes>
    </>
  )
}

/**
 * 名前の入っていない入口。この端末で一度でも開けた名前があればそこへ送る。
 * 覚えが無ければ名前を入れる（または名前入りの URL を開く）。
 *
 * 打ち間違えたまま覚えると、共有スペースは開けるのに書くときだけ弾かれて、
 * 何が悪いのか分からなくなる。名前は入れた時点で照らし合わせておく。
 */
function UserPicker() {
  useDocumentTitle(null)
  const navigate = useNavigate()
  const [params] = useSearchParams()
  const remembered = rememberedUser()
  const [name, setName] = useState('')
  const [users, setUsers] = useState<string[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const native = Capacitor.isNativePlatform()
  const next = safeNext(params.get('next'))

  useEffect(() => {
    api
      .health()
      .then((health) => setUsers(health.users))
      .catch(() => {})
  }, [])

  if (remembered) {
    const dest = next ?? `/user/${encodeURIComponent(remembered)}`
    return <Navigate to={dest} replace />
  }

  function submit(event: FormEvent) {
    event.preventDefault()
    const user = name.trim()
    if (!user) return
    // 一覧が取れなかったときは止めない。名前を入れる道まで塞ぐことになる。
    if (users && !users.includes(user)) {
      setError('その名前は登録されていないよ。綴りを確かめてね')
      return
    }
    rememberUser(user)
    const dest = next ?? `/user/${encodeURIComponent(user)}`
    navigate(dest, { replace: true })
  }

  return (
    <main className="flex min-h-dvh flex-col items-center justify-center gap-4 p-8 text-center">
      <h1 className="text-xl font-semibold">kokuboke</h1>
      <p className="text-muted max-w-sm text-sm leading-relaxed">
        {native
          ? '自分の名前を入れてね。この端末では次から覚えているよ。'
          : '自分の名前を入れるか、名前入りの URL をホーム画面に追加して使ってね。'}
      </p>
      <form onSubmit={submit} className="flex w-full max-w-xs flex-col gap-2">
        <Input
          value={name}
          onChange={(event) => {
            setName(event.target.value)
            setError(null)
          }}
          placeholder="taro"
          autoCapitalize="off"
          autoCorrect="off"
          spellCheck={false}
          autoComplete="username"
          aria-label="名前"
        />
        {error && <p className="text-destructive text-xs">{error}</p>}
        <Button type="submit" disabled={!name.trim()}>
          はじめる
        </Button>
      </form>
    </main>
  )
}

function NotFound() {
  useDocumentTitle('ページが見つかりません')
  return (
    <main className="flex min-h-dvh items-center justify-center p-8">
      <p className="text-muted text-sm">ページが見つかりません</p>
    </main>
  )
}
