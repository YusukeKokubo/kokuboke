import { createContext, useContext, useMemo, type ReactNode } from 'react'
import { Navigate, Outlet, useLocation, useParams } from 'react-router-dom'
import { spaceApi, type SpaceApi } from '@/lib/api'
import { usePush } from '@/lib/push'
import { rememberUser, rememberedUser } from '@/lib/remember'

/**
 * 画面がどのスペースに居るか。個人と家族共有スペースの違いをここに集める。
 * 一覧・会話・タグ・文書の画面は、この値の中身が変わるだけで同じものを使う。
 */
export interface Space {
  kind: 'personal' | 'family'
  /** 会話一覧の URL。会話画面の戻り先。 */
  home: string
  /** タグ一覧の URL。 */
  tags: string
  /** 一つのタグ本文への経路。 */
  tagHref(tag: string): string
  /** プロフィール（`profile.md`）への経路。 */
  profile: string
  /** AGENTS.md（人格）への経路。 */
  agents: string
  /** organize.md への経路。 */
  organize: string
  /** 日記への経路。push で一人に聞く仕組みなので、共有スペースには無い。 */
  diary?: string
  /** 朝のニュースのまとめへの経路。日記と同じく、共有スペースには無い。 */
  news?: string
  /** 見張りへの経路。知らせは push で一人に届けるので、共有スペースには無い。 */
  watch?: string
  title: string
  subtitle: string
  /** タグ一覧の見出し。家族か個人か、タイトルだけで分かるようにする。 */
  tagsTitle: string
  /** プロフィールの見出し。家族か個人か、タイトルだけで分かるようにする。 */
  profileTitle: string
  /** AGENTS.md の見出し。家族か個人か、タイトルだけで分かるようにする。 */
  agentsTitle: string
  /** 整理の方針の見出し。家族か個人か、タイトルだけで分かるようにする。 */
  organizeTitle: string
  /** まだ何も無いときの誘い文。 */
  emptyHint: ReactNode
  /** トップで新しい会話を始めるときの呼びかけ。 */
  greeting: string
  /** 発言に添える名前。個人のスペースでは URL 自体がその人のものなので付けない。 */
  author?: string
  /** このスペースの持ち主。共有スペースは誰のものでもないので undefined。 */
  owner?: string
  api: SpaceApi
  /** 会話画面への経路。 */
  href(id: string): string
  /** 文書を読み直す目印。スペースが変われば読み直させる。 */
  docKey(): string
  /**
   * 順番待ちで弾かれたときの言い換え。共有スペースでは「誰か」が話しているので、
   * サーバーの言い方のままだと自分が待たされている理由が分からない。
   */
  busyNotice(message: string): string
  /**
   * この端末で開けた名前を残す。存在しない名前を覚えると、次から壊れた画面へ
   * 送られ続けるので、読み込みが通ってから呼ぶ。
   */
  confirm(): void
}

const SpaceContext = createContext<Space | null>(null)

export function useSpace(): Space {
  const space = useContext(SpaceContext)
  if (!space) throw new Error('スペースの外で useSpace を呼んでいます')
  return space
}

/** その人の会話一覧の URL。スペースの外（管理画面）からも組み立てる。 */
export function personalHome(user: string): string {
  return `/user/${encodeURIComponent(user)}`
}

/** 会話画面への経路。`home` は一覧の URL。 */
export function topicHref(home: string, id: string): string {
  return `${home}/${encodeURIComponent(id)}`
}

/** タグ一覧への経路。会話 id より先に置くので、`:id` に食われない。 */
export function tagsHref(home: string): string {
  return `${home}/tags`
}

/** 一つのタグ本文への経路。ファイルは `tags/{tag}.md`。 */
export function tagHref(home: string, tag: string): string {
  return `${tagsHref(home)}/${encodeURIComponent(tag)}.md`
}

/** プロフィールへの経路。ファイルは `profile.md`。 */
export function profileHref(home: string): string {
  return `${home}/profile.md`
}

/** AGENTS.md への経路。会話 id より先に置くので、`:id` に食われない。 */
export function agentsHref(home: string): string {
  return `${home}/AGENTS.md`
}

/** organize.md への経路。会話 id より先に置くので、`:id` に食われない。 */
export function organizeHref(home: string): string {
  return `${home}/organize.md`
}

/** 日記の一覧への経路。会話 id より先に置くので、`:id` に食われない。 */
export function diaryHref(home: string): string {
  return `${home}/diary`
}

/** 一日分の日記への経路。 */
export function diaryDayHref(home: string, date: string): string {
  return `${diaryHref(home)}/${date}`
}

/** 朝のまとめの棚への経路。会話 id より先に置くので、`:id` に食われない。 */
export function newsHref(home: string): string {
  return `${home}/news`
}

/** 関心の帳面への経路。 */
export function newsBookHref(home: string): string {
  return `${newsHref(home)}/interests`
}

/** 見張りの一覧への経路。会話 id より先に置くので、`:id` に食われない。 */
export function watchHref(home: string): string {
  return `${home}/watch`
}

/** 個人のスペース記述子。Sidebar からも組み立てる。 */
export function personalSpace(user: string): Space {
  const home = personalHome(user)
  return {
    kind: 'personal',
    home,
    tags: tagsHref(home),
    tagHref: (tag) => tagHref(home, tag),
    profile: profileHref(home),
    agents: agentsHref(home),
    organize: organizeHref(home),
    diary: diaryHref(home),
    news: newsHref(home),
    watch: watchHref(home),
    title: user,
    subtitle: '会話',
    tagsTitle: `${user}のタグ`,
    profileTitle: `${user}のプロフィール`,
    agentsTitle: `${user}のAGENTS.md`,
    organizeTitle: `${user}の整理の方針`,
    owner: user,
    greeting: `${user}さん、何か話そうか`,
    emptyHint: (
      <>
        話しかけてみて。
        <br />
        名前とタグは、あとから付くよ。
      </>
    ),
    api: spaceApi(`/api/users/${encodeURIComponent(user)}`),
    href: (id) => topicHref(home, id),
    docKey: () => user,
    busyNotice: (message) => message,
    confirm: () => rememberUser(user),
  }
}

/** 家族共有スペースの記述子。Sidebar からも組み立てる。 */
export function familySpace(author: string): Space {
  return {
    kind: 'family',
    home: '/family',
    tags: tagsHref('/family'),
    tagHref: (tag) => tagHref('/family', tag),
    profile: profileHref('/family'),
    agents: agentsHref('/family'),
    organize: organizeHref('/family'),
    title: '共有スペース',
    subtitle: '家族のメモ・買い物',
    tagsTitle: '家族のタグ',
    profileTitle: '家族のプロフィール',
    agentsTitle: '家族のAGENTS.md',
    organizeTitle: '家族の整理の方針',
    greeting: '何を残す？',
    emptyHint: (
      <>
        買い物リストや旅行のメモなど、
        <br />
        家族みんなの話を始めてみて。
      </>
    ),
    author,
    api: spaceApi('/api/family', author),
    href: (id) => topicHref('/family', id),
    docKey: () => 'family',
    busyNotice: (message) =>
      message.includes('前の返答をまだ書いています')
        ? 'いま誰かが話しとる。少し待ってから試してね'
        : message,
    confirm: () => {},
  }
}

/** 個人のスペース。`/user/:user` の下。 */
export function PersonalSpace() {
  const { user = '' } = useParams()
  const space = useMemo(() => personalSpace(user), [user])
  usePush(user)

  return (
    <SpaceContext.Provider value={space}>
      <Outlet />
    </SpaceContext.Provider>
  )
}

/**
 * 家族共有スペース。`/family` の下。
 * 書くには名乗る名前が要るので、覚えが無ければ入口へ送り、戻り先を渡す。
 */
export function FamilySpace() {
  const location = useLocation()
  const author = rememberedUser()

  const space = useMemo(() => (author ? familySpace(author) : null), [author])
  usePush(author ?? '')

  if (!space) {
    return <Navigate to={`/user?next=${encodeURIComponent(location.pathname)}`} replace />
  }

  return (
    <SpaceContext.Provider value={space}>
      <Outlet />
    </SpaceContext.Provider>
  )
}
