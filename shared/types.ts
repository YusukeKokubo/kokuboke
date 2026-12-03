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
}

export type EngineId = 'claude' | 'antigravity'

/** CLI の --effort。考える深さ。浅いほど一文字目が早い。 */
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

/** 一日分の棚。日付は 04:00 区切り（server/lib/day.ts）。 */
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

// --- 見張り（言葉で頼んだことを、決まった間隔で Web に見に行って知らせる） ---

/** 見回りの間隔（時間）。相手のサイトに迷惑をかけないよう、選べるのはこれだけ。 */
export const WATCH_EVERY_HOURS = [3, 6, 12, 24] as const

/**
 * 見張り一件。本人が書くのは request だけ。見に行くページ（url）は、
 * 作ったときに AI が Web を探して決める。決まるまでは null。
 */
export interface Watch {
  id: string
  name: string
  /** 何を見張って、何を知らせてほしいか。本人の言葉のまま AI に渡す。 */
  request: string
  url: string | null
  /** AI がそのページを選んだ理由の一文。 */
  urlNote: string
  everyHours: number
  enabled: boolean
  createdAt: string
}

/** ページから AI が拾い出した一件。 */
export interface WatchItem {
  /** 見回りをまたいで同じものを指す鍵。ページのリンクか、無ければ名前。 */
  key: string
  title: string
  /** ページに実際にあったリンクだけ。無ければ null。 */
  url: string | null
  /** 比べるための値段（円）。値段の無いものは null。 */
  price: number | null
  /** 値段の書きぶり。「45,320円/人（大人2名）」。 */
  priceLabel: string
}

/** 知らせた一件の中の一つ。 */
export interface WatchHitItem extends WatchItem {
  /** 前に見たときの値段。初めて見たものは null。 */
  previousPrice: number | null
  /** AI が書いた、知らせる理由の一文。 */
  reason: string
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

/** いまやっとること。探す（ページを決める）か、見る（ページを読んで比べる）か。 */
export type WatchWork = 'finding' | 'checking'

/** 画面に出す見張り。設定に、最後に見た様子を足したもの。 */
export interface WatchView extends Watch {
  checkedAt: string | null
  error: string | null
  /** 最後に拾い出した件数。 */
  itemCount: number
  working: WatchWork | null
}

export interface WatchOverview {
  watches: WatchView[]
  /** 新しい順。 */
  hits: WatchHit[]
  hasDevice: boolean
}

/** 一件の見張りの、最後に拾い出したもの。 */
export interface WatchDetail {
  watch: WatchView
  items: WatchItem[]
}

// --- 目標とアイデア ---

/** 目標を進める間隔（日）。 */
export const GOAL_EVERY_DAYS = [1, 2, 3, 7] as const
export type GoalEveryDays = (typeof GOAL_EVERY_DAYS)[number]

/** 進める時の範囲。夜（server/lib/day.ts の QUIET_FROM〜QUIET_UNTIL）は通知を鳴らさないので選べない。 */
export const GOAL_HOUR_FROM = 7
export const GOAL_HOUR_TO = 21

export type GoalStepState = 'todo' | 'doing' | 'done' | 'dropped'

export interface GoalStep {
  id: string
  text: string
  state: GoalStepState
}

/** AI が本人に決めてほしいこと。返事が来るまで、その目標は先へ進めない。 */
export interface GoalAsk {
  text: string
  /** 押すだけで答えられる候補。画面は自由に書く欄も出す。 */
  choices: string[]
}

/**
 * 目標。会話（トピック）のフォルダの goal.json に置く。
 * AI が進めた中身は会話の発言として積み、ここには計画と予定だけを持つ。
 */
export interface GoalPlan {
  kind: 'goal'
  /** 達成した姿。計画を作るまでは空。 */
  outcome: string
  steps: GoalStep[]
  everyDays: GoalEveryDays
  /** 進める時（GOAL_HOUR_FROM〜GOAL_HOUR_TO）。 */
  hour: number
  paused: boolean
  /** 最後に進めた（計画を作った）時刻。次に進める日はここから数える。計画を作るまでは null。 */
  lastRunAt: string | null
  ask: GoalAsk | null
  /** AI が最後に直す前の手順。「戻す」で戻す。戻したら null。 */
  previousSteps: GoalStep[] | null
}

/** 本人が画面から直せる欄。送った欄だけ変わる。 */
export type GoalPatch = Partial<Pick<GoalPlan, 'outcome' | 'steps' | 'everyDays' | 'hour' | 'paused'>>

/** アイデア。放り込んだらすぐ一度広げ、触られないままひと月たったら一度だけ聞く。 */
export interface IdeaPlan {
  kind: 'idea'
  expandedAt: string | null
  nudgedAt: string | null
}

export type Plan = GoalPlan | IdeaPlan

/** 裏で走っている仕事。 */
export type GoalWork = 'drafting' | 'running' | 'expanding'

export interface GoalState {
  plan: Plan | null
  working: GoalWork | null
  /** 次に進める時刻。止めているとき、返事待ち、アイデアは null。 */
  nextAt: string | null
}

/** 目標の一覧の一行。 */
export interface GoalView extends GoalState {
  plan: Plan
  topic: Topic
}

export interface GoalOverview {
  goals: GoalView[]
  hasDevice: boolean
}
