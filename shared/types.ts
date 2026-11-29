export type Role = 'user' | 'assistant'

export interface Message {
  id: string
  role: Role
  text: string
  /** /media/... 形式の URL。 */
  images: string[]
  /**
   * テキスト・PDF。保存はファイル名、返すときは /media/... 。
   * 古いログには無いので、読む側は空配列として扱う。
   */
  files?: string[]
  /** ISO 8601 */
  at: string
  /** 共有スペースの user 発言だけ。個人スペースでは付けない。 */
  author?: string
  /** 「いまなにしとる」の問いかけだけ。画面が答えの穴埋めとして出す。 */
  form?: DiaryForm
}

/** 穴埋めの一行。見出しと、押すだけで入る候補。 */
export interface DiaryFormField {
  /** 答えの行の頭にも付く。「どこで」。 */
  label: string
  choices: string[]
}

export interface DiaryForm {
  fields: DiaryFormField[]
}

export type EngineId = 'claude'

/** Claude Code の --effort。考える深さ。浅いほど一文字目が早い。 */
export type Effort = 'low' | 'medium' | 'high' | 'xhigh' | 'max'

export interface EngineInfo {
  id: EngineId
  label: string
  note: string
  /** effort は考える深さを選べるモデルか。 */
  models: Array<{ id: string; label: string; effort?: boolean }>
  /** 考える深さの選択肢。選べるエンジンだけが持つ。 */
  efforts?: Array<{ id: Effort; label: string }>
}

/**
 * 名前がまだ付いていない会話の見出し。
 * 画面は表示のたびに使う。
 */
export const NO_NAME = 'まだ名前のない話'

export interface Topic {
  /** URL の id（uuid）。 */
  slug: string
  /** まだ名前を付けていないときは空文字。画面側で仮の見出しを出す。 */
  name: string
  createdAt: string
  engine: EngineId
  model: string
  /** 考える深さ。選んでいなければ null（CLAUDE_EFFORT か CLI の既定）。 */
  effort: Effort | null
  modelLabel: string
  tags: string[]
  lastMessageAt: string | null
  preview: string | null
}

export interface Tag {
  name: string
  emoji: string
  /** tags/{name}.md の中身。無ければ空文字。 */
  text: string
  /** 一覧の棚。空なら棚なし。会話には付かない。 */
  group: string
}

/** タグ一覧の整理。LLM は提案まで、どれを書くかは人が決める。 */
export type TagOrganizeAction =
  | { type: 'merge'; from: string; to: string }
  | { type: 'shelf'; name: string; group: string }
  | { type: 'remove'; name: string }

/** 整理案の同一性。採用と見送りを分けるときに使う。 */
export function organizeActionKey(action: TagOrganizeAction): string {
  if (action.type === 'merge') return `merge:${action.from}:${action.to}`
  if (action.type === 'shelf') return `shelf:${action.name}:${action.group}`
  return `remove:${action.name}`
}

/**
 * CLI を走らせているあいだの知らせ。会話とタグの下書きで同じ形なので、
 * サーバーの流す側（streamAgent）も画面の受ける側もここを共有する。
 */
export type AgentProgressEvent =
  | { type: 'delta'; text: string }
  /**
   * 「ファイルを見ています」のような途中の様子。本文ではないので溜めずに、
   * 届いた最後の一つだけを出す。
   */
  | { type: 'activity'; label: string }
  | { type: 'error'; message: string }

export type OrganizeEvent =
  | AgentProgressEvent
  | { type: 'done'; actions: TagOrganizeAction[]; modelLabel: string }

/** SSE で流すイベント。 */
export type ChatEvent =
  | AgentProgressEvent
  | { type: 'accepted'; message: Message }
  /** shouldName / shouldTag が立っていたら、サーバーが命名・タグ付けを始める頃合い。 */
  | { type: 'done'; message: Message; shouldName?: boolean; shouldTag?: boolean }

/**
 * タグ本文の下書き。AI はファイルを書き換えず、新しい全文を返すだけ。
 * 保存するかどうかは画面で決める。
 */
export type SummaryEvent = AgentProgressEvent | { type: 'done'; text: string; modelLabel: string }

/** スペース直下の profile.md。無ければ空文字。 */
export interface Profile {
  profile: string
}

/** ユーザー直下の AGENTS.md（人格）。無ければ空文字。 */
export interface Agents {
  agents: string
}

/** スペース直下の organize.md。無ければ空文字。 */
export interface Organize {
  organize: string
}

/** 動いているイメージと GitHub の main のずれ。管理画面が見る。 */
export interface UpdateStatus {
  /** このイメージを作った元のコミット。焼き込まれていなければ null。 */
  commit: string | null
  /** main の先頭。尋ねられなければ null。 */
  latest: string | null
  /** 何コミット遅れているか。分からなければ null。 */
  behind: number | null
  /** 遅れているコミットの一行目。新しい順。 */
  commits: string[]
  /**
   * docker-compose.yml が変わっているか。Watchtower はイメージを差し替えるだけで
   * コンテナの設定は今のものを引き継ぐので、これが立っている回は SSH が要る。
   */
  composeChanged: boolean
  /**
   * 文書だけの差か。ワークフローは .md と docs/ を無視するので、ここだけの
   * 違いならイメージは作られていない。押しても入れ替わらない。
   */
  docsOnly: boolean
  /** 更新を叩ける状態か（Watchtower の設定が届いているか）。 */
  canUpdate: boolean
  /** 確認そのものに失敗したときの理由。 */
  error?: string
}

/** CLI のログインの様子。管理画面がエンジンごとに見る。 */
export interface EngineLogin {
  engine: EngineId
  /** CLI が入っているか。 */
  installed: boolean
  /** ログインしていれば、そのアカウントのメール。 */
  account: string | null
  /**
   * ログインの手続き。waiting のあいだは url を誰かがブラウザで開いて認証するのを
   * CLI が待っている。needsCode のエンジン（Claude Code）は、認証のあとに出る
   * コードを貼って返すまで終わらない。済むと idle に戻り、account が埋まる。
   */
  flow:
    | { phase: 'idle' }
    | {
        phase: 'waiting'
        url: string
        needsCode: boolean
        /** コードを貼ったあとに CLI が言ったこと。形の違うコードだと、断ってまた待つ。 */
        notice?: string
      }
    | { phase: 'failed'; message: string }
}

/** 更新を頼んだ結果。 */
export interface UpdateResult {
  /**
   * 差し替えが始まったか。始まると返事が返る前にこちらが止められるので、
   * 「返事が返らなかった」ことをそのまま合図として扱う。
   */
  replacing: boolean
  /** 返事が返ってきたときの内訳。何も差し替わらなければ updated が 0。 */
  summary: { scanned?: number; updated?: number; failed?: number; skipped?: number } | null
}

/** いちばん新しい会話の一行。家族共有スペースの入口と管理画面が使う。 */
export interface FamilyActivityEntry {
  slug: string
  name: string
  /** 空白を畳んだ先頭〜80字。 */
  text: string
  imageCount: number
  fileCount: number
  at: string
  id: string
  /** 直近の発言が user なら、その author。共有スペースだけ付く。 */
  author?: string
}

/** 管理画面の「最新の会話」。誰の会話かが付く。 */
export type ActivityEntry = FamilyActivityEntry & { user: string }

/** サーバーが出したログの一行。診断の画面が見る。 */
export interface LogEntry {
  at: string
  level: 'log' | 'warn' | 'error'
  text: string
}

/** CLI を一回走らせた記録。時間はどれも起動からのミリ秒で、届かなかったものは null。 */
export interface AgentRun {
  at: string
  engine: EngineId
  model: string
  /** CLI に渡した深さ。渡していなければ null（CLI の既定）。 */
  effort: string | null
  /** 最初の行（CLI の支度が済んだところ）まで。 */
  initMs: number | null
  /** 本文の一文字目まで。 */
  firstMs: number | null
  totalMs: number
  /** 道具を使い始めた回数。 */
  tools: number
  /** `code=0` や `SIGTERM`。 */
  exit: string
}

/** 「いまなにしとる」を聞く設定。人ごと。管理画面が書く。 */
export interface DiarySettings {
  enabled: boolean
  /** 聞き始める時（4〜23）。日記の一日が 4 時に始まるので、それより前は選べない。 */
  from: number
  /** 聞き終わる時（5〜24）。この時ちょうどまで。 */
  to: number
  /** 一日に聞く回数。 */
  count: number
}

/** 管理画面の一人分。端末が無ければオンにしても聞かない。 */
export interface DiaryAdminEntry {
  user: string
  settings: DiarySettings
  hasDevice: boolean
  /** 今日聞く予定の時刻（HH:MM）と、聞いたかどうか。 */
  today: { at: string; state: 'pending' | 'asked' | 'skipped' }[]
}

/** 日記の一日分。答えは本人の発言をそのまま、記録は AI がまとめたもの。 */
export interface DiaryEntry {
  /** YYYY-MM-DD。04:00 から翌 04:00 までを一日とする。 */
  date: string
  /** 元の会話の URL の id。 */
  topic: string
  answers: { at: string; text: string }[]
  record: string
  /** 人が記録を直したか。直した日は作り直しで上書きしない。 */
  edited: boolean
}

/** 日記の一覧の一行。答えの無かった日は entry が無い。 */
export interface DiaryDay {
  date: string
  topic: string
  answers: number
  /** 一覧に出す答えの一つ目。 */
  firstAnswer: string | null
  /** 記録の頭。 */
  preview: string | null
}

/** profile.md の直し案の一件。足す・直す・消す。 */
export type ProfileChange =
  | { id: string; type: 'add'; text: string; dates: string[] }
  | { id: string; type: 'replace'; from: string; to: string; dates: string[] }
  | { id: string; type: 'remove'; text: string; reason: string }

export interface ProfileProposal {
  at: string
  changes: ProfileChange[]
  /** 案を作ったときの profile.md の上限（字）。 */
  limit: number
}

// --- 朝のニュースのまとめ ---

/** 朝のまとめの設定。既定は止めてある。 */
export interface NewsSettings {
  enabled: boolean
  /** 届ける時（5〜11）。棚は 4 時の締めの後に作っておく。 */
  hour: number
}

/** 関心の帳面の一件。RSS は queries ごとに引く。 */
export interface NewsInterest {
  id: string
  name: string
  queries: string[]
  /** 0〜1。大きいほど上から引き、棚にも多く出す。 */
  weight: number
  /** 探りで入った、まだ様子見の関心。反応があれば日曜の直しで外れる。 */
  trial: boolean
  /** どこから入ったかの一言。「この前の会話」「手で足した」など。 */
  origin: string
  addedAt: string
}

/** 手で足した RSS。検索ではなく、新しい記事を丸ごと候補にする。 */
export interface NewsFeed {
  id: string
  name: string
  url: string
}

export interface NewsInterests {
  interests: NewsInterest[]
  feeds: NewsFeed[]
  /** 最後に帳面を直した日（YYYY-MM-DD）。 */
  evolvedOn: string | null
}

export type NewsReaction = 'more' | 'less'

export interface NewsCard {
  id: string
  title: string
  /** 元記事。AI には書かせず、候補から引き直す。前は Google News の飛び先が入っていた棚もある。 */
  url: string
  source: string
  publishedAt: string | null
  /** RSS の抜粋。 */
  excerpt: string | null
  /** 元記事の OGP の画像。取れなければ RSS に付いてきた画像。前の棚には無い。 */
  image?: string | null
  /** 並べる見出し。おおむね関心の名前。 */
  group: string
  /** どこから来たか。関心の id か、RSS の id。 */
  from: string
  /** 帳面の外から出した探りの一枚。 */
  explore: boolean
  reaction?: NewsReaction
  openedAt?: string
  /** 「この話をする」で始めた会話の id。 */
  talkedTopic?: string
}

/** 一日分の棚。日付は日記と同じく 04:00 区切り。 */
export interface NewsShelf {
  date: string
  builtAt: string
  /** push を送った時刻。遅すぎて送らなかった日は skipped。 */
  delivered?: { at: string; skipped: boolean }
  /** 棚を開いた時刻。開いていない日のカードは外れとして数えない。 */
  viewedAt?: string
  cards: NewsCard[]
}

/** 帳面の直しの記録。一件ずつ戻せるよう、前と後を丸ごと持つ。 */
export interface NewsRevision {
  id: string
  at: string
  kind: 'add' | 'update' | 'remove'
  before: NewsInterest | null
  after: NewsInterest | null
  reason: string
  revertedAt?: string
}

/** 棚の画面が最初に読むもの。 */
export interface NewsOverview {
  today: string
  settings: NewsSettings
  hasDevice: boolean
  /** 画面から頼んだ棚づくりの最中か。 */
  building: boolean
  /** 今日の棚。まだ無ければいちばん新しい棚。 */
  shelf: NewsShelf | null
  /** 棚のある日。新しい順。 */
  dates: string[]
}

/** 帳面の画面が読むもの。 */
export interface NewsBook {
  book: NewsInterests
  /** 新しい順。 */
  revisions: NewsRevision[]
}

// --- 見張り（ページを定期的に見て、条件に合う変化を知らせる） ---

/** 見回りの間隔（時間）。相手のサイトに迷惑をかけないよう、選べるのはこれだけ。 */
export const WATCH_EVERY_HOURS = [3, 6, 12, 24] as const

/** 見張り一件。URL の形で読み手（じゃらん・素のページ）が決まる。 */
export interface Watch {
  id: string
  name: string
  url: string
  /** 何を知らせてほしいか。本人の言葉のまま AI に渡して判定させる。 */
  condition: string
  everyHours: number
  enabled: boolean
  createdAt: string
}

/** ページから読み取った一件。じゃらんなら宿一軒、素のページならページ全体で一件。 */
export interface WatchItem {
  /** 見回りをまたいで同じものを指す鍵。じゃらんは宿の番号。 */
  key: string
  title: string
  url: string | null
  /** 比べるための値段（円）。値段の無い読み手は null。 */
  price: number | null
  /** 値段の書きぶり。「45,320円/人（大人2名利用時）」。 */
  priceLabel: string
  /** AI に渡す補足。エリア、評価、プランなど。素のページは本文。 */
  detail: string
  image: string | null
}

/** 知らせた一件の中の一つ。 */
export interface WatchHitItem {
  key: string
  title: string
  url: string | null
  price: number | null
  priceLabel: string
  /** 前に見たときの値段。初めて見たものは null。 */
  previousPrice: number | null
  /** AI が書いた、知らせる理由の一文。 */
  reason: string
  image: string | null
}

/** 知らせた記録。一回の見回りで一件。 */
export interface WatchHit {
  id: string
  watchId: string
  watchName: string
  at: string
  /** 通知に出した一行。 */
  headline: string
  items: WatchHitItem[]
}

/** 画面に出す見張り。設定に、最後に見た様子を足したもの。 */
export interface WatchView extends Watch {
  /** 読み手の名前。「じゃらん」「ページ」。 */
  source: string
  checkedAt: string | null
  error: string | null
  /** いまページに載っとる件数。 */
  itemCount: number
  checking: boolean
}

export interface WatchOverview {
  watches: WatchView[]
  /** 新しい順。 */
  hits: WatchHit[]
  hasDevice: boolean
}

/** 一件の見張りの、いまページに載っとるもの。読み取りが合っとるかを確かめる用。 */
export interface WatchDetail {
  watch: WatchView
  items: WatchItem[]
}
