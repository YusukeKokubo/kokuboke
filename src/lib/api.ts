import type {
  ActivityEntry,
  AgentRun,
  ChatEvent,
  Agents,
  DiaryAdminEntry,
  DiaryDay,
  DiaryEntry,
  DiarySettings,
  Effort,
  EngineId,
  EngineInfo,
  EngineLogin,
  FamilyActivityEntry,
  LogEntry,
  Message,
  NewsBook,
  NewsCard,
  NewsInterests,
  NewsOverview,
  NewsReaction,
  NewsSettings,
  Organize,
  OrganizeEvent,
  Profile,
  ProfileProposal,
  SummaryEvent,
  Tag,
  TagOrganizeAction,
  Topic,
  UpdateResult,
  UpdateStatus,
  Watch,
  WatchDetail,
  WatchOverview,
  WatchView,
} from '../../shared/types'
import type { ConsultTurn } from '../../shared/tag-consult'

/** 見張りを足す・直すときに送る分。見に行くページは AI が探すので送らない。 */
export type WatchInput = Pick<Watch, 'name' | 'request' | 'everyHours' | 'enabled'>

async function unwrap<T>(res: Response): Promise<T> {
  if (!res.ok) throw new Error(await errorMessage(res))
  if (res.status === 204) return undefined as T
  // 204 以外でも本文が空のことがある（202 など）。空を JSON として読むと落ちる。
  const body = await res.text()
  return (body ? JSON.parse(body) : undefined) as T
}

async function errorMessage(res: Response): Promise<string> {
  try {
    const body = (await res.json()) as { error?: string }
    if (body.error) return body.error
  } catch {
    // JSON で返ってこないこともある
  }
  return `通信に失敗しました (${res.status})`
}

/**
 * ホームに出した・回線が一瞬切れた、といった fetch の切断。
 * サーバーが本文で返す失敗（順番待ちなど）はここに入らない。
 */
export function isDisconnectError(error: unknown): boolean {
  if (error instanceof DOMException && error.name === 'AbortError') return true
  if (!(error instanceof Error)) return false
  if (error.name === 'AbortError') return true
  const message = error.message.toLowerCase()
  return (
    message === 'network error' ||
    message.includes('failed to fetch') ||
    message.includes('load failed') ||
    message.includes('networkerror') ||
    message.startsWith('net::') ||
    message.includes('aborted')
  )
}

/**
 * 前段（Cloudflare Access）のログインが切れると、API はログインの画面へ
 * 飛ばされる。fetch のまま追うと別のオリジンに行って CORS で落ち、ただの
 * 通信失敗にしか見えない。飛ばされたところで止めて、画面ごと入り直させる。
 *
 * 入り直しは /login を通す。画面のパスをそのまま開き直すと、service worker が
 * 手元の index.html を返してしまい、前段まで届かずに同じところで詰まる。
 * /login は service worker が素通しし、サーバーは next へ戻すだけ。
 */
function call(url: string, init?: RequestInit): Promise<Response> {
  return fetch(url, { ...init, redirect: 'manual' }).then((res) => {
    if (res.type !== 'opaqueredirect') return res
    const next = location.pathname + location.search
    location.assign(`/login?next=${encodeURIComponent(next)}`)
    throw new Error('ログインし直します')
  })
}

/** 名前に日本語や空白が入るので、経路に埋める前に必ず通す。 */
function path(segment: string): string {
  return encodeURIComponent(segment)
}

/** `{ text: … }` のように一つだけ包んで返る口から、中身を取り出す。 */
function only<K extends string>(key: K) {
  return (doc: Record<K, string>) => doc[key]
}

const json = {
  get: <T>(url: string, init?: RequestInit) => call(url, init).then((r) => unwrap<T>(r)),
  send: <T>(method: string, url: string, body?: unknown, init?: RequestInit) =>
    call(url, {
      ...init,
      method,
      headers: {
        ...init?.headers,
        ...(body === undefined ? undefined : { 'content-type': 'application/json' }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    }).then((r) => unwrap<T>(r)),
}

interface NewTopic {
  name?: string
  engine?: string
  model?: string
  tags?: string[]
}

/** fetch のボディから SSE の data 行だけを取り出す。 */
async function* readSSE<T>(res: Response): AsyncGenerator<T> {
  if (!res.ok) throw new Error(await errorMessage(res))
  if (!res.body) throw new Error('応答を受け取れませんでした')

  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader()
  let buffer = ''

  try {
    while (true) {
      const { value, done } = await reader.read()
      if (done) break
      buffer += value

      let boundary: number
      while ((boundary = buffer.indexOf('\n\n')) !== -1) {
        const chunk = buffer.slice(0, boundary)
        buffer = buffer.slice(boundary + 2)

        for (const line of chunk.split('\n')) {
          if (!line.startsWith('data:')) continue
          try {
            yield JSON.parse(line.slice(5).trim()) as T
          } catch {
            // 壊れた行は読み飛ばす
          }
        }
      }
    }
  } finally {
    reader.cancel().catch(() => {})
  }
}

/**
 * スペースに縛った API の面。どのスペースかは経路の根（`base`）だけの違いなので、
 * 呼ぶ側は会話の id だけ渡せばよい。共有スペースでは発言に名前が付く。
 */
export function spaceApi(base: string, author?: string) {
  const at = (id: string, suffix = ''): string => `${base}/topics/${path(id)}${suffix}`
  const tagAt = (tag: string, suffix = ''): string => `${base}/tags/${path(tag)}${suffix}`

  return {
    listTopics: () => json.get<Topic[]>(`${base}/topics`),

    getTopic: (id: string) => json.get<Topic>(at(id)),

    createTopic: (input: NewTopic = {}) => json.send<Topic>('POST', `${base}/topics`, input),

    /** エンジンとモデル、考える深さ。深さは null で既定に戻す。 */
    updateTopic: (id: string, input: { engine: string; model: string; effort?: Effort | null }) =>
      json.send<Topic>('PATCH', at(id, '/model'), input),

    /** 見出しを変える。URL は動かない。新しい会話はフォルダ名も合わせる。 */
    renameTopic: (id: string, input: { name: string }) =>
      json.send<Topic>('PATCH', at(id, '/name'), input),

    autoName: (id: string) => json.send<Topic>('POST', at(id, '/name')),

    writeTags: (id: string, tags: string[]) =>
      json.send<Topic>('PATCH', at(id, '/tags'), { tags }),

    autoTag: (id: string) => json.send<Topic>('POST', at(id, '/tags')),

    deleteTopic: (id: string) => json.send<void>('DELETE', at(id)),

    listMessages: (id: string) => json.get<Message[]>(at(id, '/messages')),

    listTags: () => json.get<Tag[]>(`${base}/tags`),

    createTag: (input: { name: string; text?: string; emoji?: string; group?: string }) =>
      json.send<Tag>('POST', `${base}/tags`, input),

    getTag: (tag: string) => json.get<Tag>(tagAt(tag)),

    saveTag: (tag: string, text: string) =>
      json.send<Tag>('PUT', tagAt(tag), { text }).then((doc) => doc.text),

    renameTag: (tag: string, input: { name?: string; emoji?: string; group?: string }) =>
      json.send<Tag>('PATCH', tagAt(tag), input),

    organizeTags: async function* (signal?: AbortSignal): AsyncGenerator<OrganizeEvent> {
      const res = await call(`${base}/tags/organize`, { method: 'POST', signal })
      yield* readSSE<OrganizeEvent>(res)
    },

    applyOrganize: (actions: TagOrganizeAction[], proposed: TagOrganizeAction[] = []) =>
      json.send<Tag[]>('POST', `${base}/tags/organize/apply`, { actions, proposed }),

    deleteTag: (tag: string) => json.send<void>('DELETE', tagAt(tag)),

    getAgents: () => json.get<Agents>(`${base}/agents`).then(only('agents')),

    saveAgents: (agents: string) =>
      json.send<Agents>('PUT', `${base}/agents`, { agents }).then(only('agents')),

    getProfile: () => json.get<Profile>(`${base}/profile`).then(only('profile')),

    saveProfile: (profile: string) =>
      json.send<Profile>('PUT', `${base}/profile`, { profile }).then(only('profile')),

    /** 日記の一覧。答えの無かった日も、会話が残っていれば並ぶ。共有スペースでは 404。 */
    listDiary: () => json.get<{ days: DiaryDay[]; today: string }>(`${base}/diary`),

    getDiary: (date: string) =>
      json.get<{ entry: DiaryEntry | null; topic: string | null }>(`${base}/diary/${path(date)}`),

    /** 記録を人が直す。答えは変わらない。 */
    saveDiary: (date: string, record: string) =>
      json.send<DiaryEntry>('PUT', `${base}/diary/${path(date)}`, { record }),

    /** 会話から書き直す。直した記録も書き直す。CLI を待つので数十秒かかる。 */
    writeDiary: (date: string) => json.send<DiaryEntry>('POST', `${base}/diary/${path(date)}/write`),

    /** 朝のまとめ。今日の棚（無ければいちばん新しい棚）と設定。共有スペースでは 404。 */
    getNews: () => json.get<NewsOverview>(`${base}/news`),

    getNewsShelf: (date: string) => json.get<NewsOverview['shelf']>(`${base}/news/shelves/${path(date)}`),

    markNewsViewed: (date: string) => json.send<void>('POST', `${base}/news/shelves/${path(date)}/viewed`),

    /** 同じものをもう一度押したら null で取り消す。 */
    reactNews: (date: string, card: string, reaction: NewsReaction | null) =>
      json.send<NewsCard>('POST', `${base}/news/shelves/${path(date)}/cards/${path(card)}/reaction`, { reaction }),

    markNewsOpened: (date: string, card: string) =>
      json.send<void>('POST', `${base}/news/shelves/${path(date)}/cards/${path(card)}/opened`),

    /** カードを置いた会話を作る。返すのは会話の id。 */
    talkNews: (date: string, card: string) =>
      json.send<{ topic: string }>('POST', `${base}/news/shelves/${path(date)}/cards/${path(card)}/talk`),

    /** 裏で今日の棚を作り直す。終わったかは getNews の building で見る。 */
    buildNews: () => json.send<{ building: boolean }>('POST', `${base}/news/build`),

    saveNewsSettings: (settings: NewsSettings) => json.send<NewsSettings>('PUT', `${base}/news/settings`, settings),

    getNewsBook: () => json.get<NewsBook>(`${base}/news/interests`),

    saveNewsBook: (book: NewsInterests) => json.send<NewsBook>('PUT', `${base}/news/interests`, book),

    revertNewsRevision: (id: string) => json.send<NewsBook>('POST', `${base}/news/revisions/${path(id)}/revert`),

    getWatches: () => json.get<WatchOverview>(`${base}/watch`),

    getWatch: (id: string) => json.get<WatchDetail>(`${base}/watch/${path(id)}`),

    /** 足すとすぐ、見に行くページを探して一回見る。終わったかは getWatches の working で見る。 */
    addWatch: (input: WatchInput) => json.send<WatchView>('POST', `${base}/watch`, input),

    saveWatch: (id: string, input: WatchInput) => json.send<WatchView>('PUT', `${base}/watch/${path(id)}`, input),

    deleteWatch: (id: string) => json.send<void>('DELETE', `${base}/watch/${path(id)}`),

    /** 裏で今すぐ見る。 */
    checkWatch: (id: string) => json.send<{ working: boolean }>('POST', `${base}/watch/${path(id)}/check`),

    /** 裏で見に行くページを探し直す。 */
    refindWatch: (id: string) => json.send<{ working: boolean }>('POST', `${base}/watch/${path(id)}/find`),

    getProfileProposal: () =>
      json.get<{ proposal: ProfileProposal | null }>(`${base}/profile/proposal`).then((doc) => doc.proposal),

    /** 選んだ案を profile.md に書く。選ばなかった案は見送り。 */
    applyProfileProposal: (picked: string[]) =>
      json
        .send<Profile>('POST', `${base}/profile/proposal/apply`, { picked })
        .then(only('profile')),

    getOrganize: () => json.get<Organize>(`${base}/organize`).then(only('organize')),

    saveOrganize: (organize: string) =>
      json.send<Organize>('PUT', `${base}/organize`, { organize }).then(only('organize')),

    /** 整理の方針の下書き。ここではファイルは変わらない。 */
    draftOrganize: async function* (signal?: AbortSignal): AsyncGenerator<SummaryEvent> {
      const res = await call(`${base}/organize/draft`, { method: 'POST', signal })
      yield* readSSE<SummaryEvent>(res)
    },

    /**
     * 発言を送って、返答を受け取りながら流す。
     * 返答中に重ねて送ると 409 が返り、readSSE がその文言のまま投げる。
     */
    sendMessage: async function* (
      id: string,
      input: { text: string; images: File[]; files?: File[] },
      signal?: AbortSignal,
    ): AsyncGenerator<ChatEvent> {
      const form = new FormData()
      form.set('text', input.text)
      if (author) form.set('author', author)
      for (const image of input.images) form.append('images', image)
      for (const file of input.files ?? []) form.append('files', file)

      const res = await call(at(id, '/messages'), { method: 'POST', body: form, signal })
      yield* readSSE<ChatEvent>(res)
    },

    /**
     * タグ本文の下書きを作らせる。ここではファイルは変わらない。
     * 保存するのは saveTag を呼んだとき。
     */
    draftTag: async function* (tag: string, signal?: AbortSignal): AsyncGenerator<SummaryEvent> {
      const res = await call(tagAt(tag, '/draft'), { method: 'POST', signal })
      yield* readSSE<SummaryEvent>(res)
    },

    /**
     * タグ本文を相談する。やり取りはこちらが持っていて、毎回丸ごと送る。
     * `current` は書きかけの本文。ここでもファイルは変わらない。
     */
    consultTag: async function* (
      tag: string,
      input: { turns: ConsultTurn[]; current: string },
      signal?: AbortSignal,
    ): AsyncGenerator<SummaryEvent> {
      const res = await call(tagAt(tag, '/consult'), {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(input),
        signal,
      })
      yield* readSSE<SummaryEvent>(res)
    },
  }
}

export type SpaceApi = ReturnType<typeof spaceApi>

/** どのスペースにも属さない口。エンジンの一覧と、管理画面。 */
export const api = {
  engines: () => json.get<EngineInfo[]>('/api/engines'),

  /** 共有スペースの直近の一行。個人の会話一覧の入口に出す。 */
  familyActivity: () =>
    json
      .get<{ entry: FamilyActivityEntry | null }>('/api/family/activity')
      .then((doc) => doc.entry),

  /** 動いているイメージと main のずれ。鍵が合わなければ 404 になる。 */
  updateStatus: (key: string) =>
    json.get<UpdateStatus>('/api/admin/status', { headers: { 'x-admin-token': key } }),

  /** CLI のログインの様子。 */
  engineLogin: (key: string, engine: EngineId) =>
    json.get<EngineLogin>(`/api/admin/login/${engine}`, { headers: { 'x-admin-token': key } }),

  /** ログインを始める。返ってきた flow の url を開いて認証する。 */
  startLogin: (key: string, engine: EngineId) =>
    json.send<EngineLogin>('POST', `/api/admin/login/${engine}`, undefined, {
      headers: { 'x-admin-token': key },
    }),

  /** 認証のあとに出たコードを渡す（Claude Code）。 */
  submitLoginCode: (key: string, engine: EngineId, code: string) =>
    json.send<EngineLogin>('POST', `/api/admin/login/${engine}/code`, { code }, {
      headers: { 'x-admin-token': key },
    }),

  /** ユーザーごとの最新の会話。詳細は各会話画面で見る。 */
  activity: (key: string) =>
    json.get<{ entries: ActivityEntry[] }>('/api/admin/activity', {
      headers: { 'x-admin-token': key },
    }),

  /** 「いまなにしとる」の設定と、今日の予定。 */
  diaryAdmin: (key: string) =>
    json.get<{ entries: DiaryAdminEntry[]; scheduler: boolean }>('/api/admin/diary', {
      headers: { 'x-admin-token': key },
    }),

  saveDiarySettings: (key: string, user: string, settings: DiarySettings) =>
    json.send<{ settings: DiarySettings }>('PUT', `/api/admin/diary/${path(user)}`, settings, {
      headers: { 'x-admin-token': key },
    }),

  /** 予定を待たずに一通送る。 */
  askNow: (key: string, user: string) =>
    json.send<{ topic: string }>('POST', `/api/admin/diary/${path(user)}/ask`, undefined, {
      headers: { 'x-admin-token': key },
    }),

  /** 日曜を待たずに profile.md の直し案を作る。 */
  proposeProfile: (key: string, user: string) =>
    json.send<{ count: number }>('POST', `/api/admin/diary/${path(user)}/profile`, undefined, {
      headers: { 'x-admin-token': key },
    }),

  /** サーバーのログ（古い順）。診断の画面が見る。 */
  serverLogs: (key: string) =>
    json.get<{ entries: LogEntry[] }>('/api/diagnostic/logs', {
      headers: { 'x-admin-token': key },
    }),

  /** CLI を走らせるごとの時間（古い順）。 */
  agentRuns: (key: string) =>
    json.get<{ runs: AgentRun[] }>('/api/diagnostic/runs', {
      headers: { 'x-admin-token': key },
    }),

  /** 診断の AI に聞く。やり取りはこちらが持っていて、毎回丸ごと送る。 */
  diagnose: async function* (
    key: string,
    turns: ConsultTurn[],
    signal?: AbortSignal,
  ): AsyncGenerator<SummaryEvent> {
    const res = await call('/api/diagnostic/ask', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-admin-token': key },
      body: JSON.stringify({ turns }),
      signal,
    })
    yield* readSSE<SummaryEvent>(res)
  },

  /**
   * Watchtower に「今見に行け」と頼む。差し替えが始まると、返事が返る前に
   * こちらが止められて接続が切れる。それは失敗ではないので、繋がらなかった
   * ときは差し替えが始まったものとして扱う（null を返す）。設定が足りない
   * などのはっきりした失敗は、サーバーが本文で返すのでそちらを投げる。
   */
  requestUpdate: (key: string): Promise<UpdateResult | null> =>
    call('/api/admin/update', {
      method: 'POST',
      headers: { 'x-admin-token': key },
    }).then(
      async (r) => {
        if (!r.ok) throw new Error(await errorMessage(r))
        return (await r.json()) as UpdateResult
      },
      () => null,
    ),

  /**
   * 戻ってきたかどうかと、どのコミットで動いているか。
   *
   * 期限を付けているのは、入れ替えの最中に掴んだ接続が、切れたことも返って
   * こないまま宙ぶらりんになることがあるため。期限が無いと待ちの輪がそこで
   * 止まって、いつまでも「入れ替え中」のままになる。
   */
  health: () =>
    json.get<{ ok: boolean; users: string[]; commit: string | null; push?: boolean }>('/api/health', {
      cache: 'no-store',
      signal: AbortSignal.timeout(5000),
    }),

  /** Android 殻が FCM トークンをその人に付ける。ブラウザからは呼ばない。 */
  registerDevice: (user: string, token: string) =>
    json.send<void>('POST', `/api/users/${path(user)}/devices`, { token }),

  unregisterDevice: (user: string, token: string) =>
    json.send<void>('DELETE', `/api/users/${path(user)}/devices`, { token }),
}
