import type { Context } from 'hono'
import type { EngineId } from '../../shared/types'
import { config } from '../config'
import { BadRequestError, NotFoundError } from '../errors'
import { resolveModel, type ModelChoice } from '../agent'
import type { Audience } from '../agent/prompt'
import {
  asTopicName,
  assertAuthor,
  assertUser,
  familyUser,
  type TopicName,
  type UserName,
} from '../store/paths'
import { resolveTopic } from '../store/topic'
import { readProfile } from '../store/user'

/**
 * 個人のスペースと家族共有スペースの違いをまとめた値。
 *
 * store 層では両者はただの user 配下で、`topicDir` から下はまったく同じ道を通る。
 * 違うのは経路の形・順番待ちの鍵の粒度・発言者を名乗るかどうか・AI への説明だけ。
 * その差をここに集めて、ハンドラは一つだけ書き、経路を両方に載せる。
 */
export interface Space {
  kind: 'personal' | 'family'
  user: UserName
  /** 画像 URL の `/media/` 直下に置く区切り。 */
  mediaSegment: string
  /** AI に「誰と話しているか」を説明するための材料。 */
  audience: Audience
  /**
   * 順番待ちの鍵。個人は人ごとに一つで、同じ人の多重送信をここで弾く。
   * 共有スペースは会話ごとで、別の話なら家族が同時に話せる。
   */
  busyKey(id: TopicName): string
  /** 発言者。共有スペースは必ず名乗る。個人は URL 自体がその人のものなので付けない。 */
  authorOf(body: Record<string, unknown>): string | undefined
  /** profile.md の中身。無ければ空文字。 */
  profile(): Promise<string>
  /**
   * 朝のニュースのまとめがあるか。push で一人に届ける仕組みなので個人だけ。
   * 経路は両方に載せ、共有スペースでは 404 を返す。
   */
  news: boolean
  /** 見張りがあるか。知らせを push で一人に届ける仕組みなので個人だけ。 */
  watch: boolean
  /** 目標とアイデアがあるか。進めた知らせを push で一人に届ける仕組みなので個人だけ。 */
  goals: boolean
  /**
   * 選べるエンジン。Antigravity は契約した本人（ANTIGRAVITY_USERS）の個人スペースだけ。
   * 規約が一つの契約を何人かで分けるのを禁じているので、共有スペースには出さない。
   */
  engines: readonly EngineId[]
}

/** `/media/family/...` と `/api/family/...` で使う区切り。config が USERS に禁じている。 */
const FAMILY = 'family'

function personalSpace(user: UserName): Space {
  return {
    kind: 'personal',
    user,
    mediaSegment: user,
    audience: { kind: 'personal', user },
    busyKey: () => user,
    authorOf: () => undefined,
    profile: () => readProfile(user),
    news: true,
    watch: true,
    goals: true,
    engines: config.antigravityUsers.includes(user) ? ['claude', 'antigravity'] : ['claude'],
  }
}

function familySpace(): Space {
  const user = familyUser()
  return {
    kind: 'family',
    user,
    mediaSegment: FAMILY,
    audience: { kind: 'family' },
    busyKey: (id) => `${user}:${id}`,
    authorOf: (body) => {
      const raw = typeof body.author === 'string' ? body.author.trim() : ''
      if (!raw) {
        throw new BadRequestError('発言者を指定してください')
      }
      return assertAuthor(raw)
    },
    profile: () => readProfile(user),
    news: false,
    watch: false,
    goals: false,
    engines: ['claude'],
  }
}

/**
 * 個人と共有スペースの両方の経路を返す。ハンドラは一つで足りる。
 * 共有スペースの側に `:user` は無いので、`resolveSpace` は名前の有無で見分ける。
 */
export function spacePaths(suffix = ''): string[] {
  return [`/api/users/:user${suffix}`, `/api/${FAMILY}${suffix}`]
}

/** 会話を指す経路。id は一段だけ。 */
export function topicPaths(suffix = ''): string[] {
  return spacePaths(`/topics/:topic${suffix}`)
}

export function tagPaths(suffix = ''): string[] {
  return spacePaths(`/tags/:tag${suffix}`)
}

/**
 * 経路からどのスペースかを決める。共有スペースの経路に `:user` は無いので、
 * 名前が取れなければ共有スペース。名前が取れたなら USERS に照らす。
 */
export function resolveSpace(c: Context): Space {
  const named = c.req.param('user')
  return named === undefined ? familySpace() : personalSpace(assertUser(named))
}

/**
 * `/media/` の下だけは区切りが一つしかなく、名前の位置に `family` が入る。
 * config が USERS に `family` を禁じているので、人の名前と取り違えることはない。
 */
export function resolveMediaSpace(c: Context): Space {
  const segment = c.req.param('user') ?? ''
  return segment === FAMILY ? familySpace() : personalSpace(assertUser(segment))
}

/** 経路から取り出したうえで、実体があることまで確かめる。 */
export async function requireTopic(
  c: Context,
): Promise<{ space: Space; id: TopicName; slug: string }> {
  const space = resolveSpace(c)
  const raw = c.req.param('topic') ?? ''
  const found = await resolveTopic(space.user, raw)
  if (!found) {
    if (!asTopicName(raw)) {
      throw new BadRequestError('名前が不正です')
    }
    throw new NotFoundError('会話が見つかりません')
  }
  return { space, id: found.folder, slug: found.slug }
}

/** このスペースで選べないエンジンを頼まれたら弾く。指定が無ければ既定に任せるので通す。 */
export function assertEngine(space: Space, engine: unknown): void {
  if (engine === undefined || engine === null) return
  if (!space.engines.includes(engine as EngineId)) {
    throw new BadRequestError('このスペースでは選べないエンジンです')
  }
}

/**
 * 会話のモデルを決める。選べないエンジンを持っていたら（ANTIGRAVITY_USERS から
 * 外したあとの会話など）既定に落とす。スペースの会話を CLI に渡す道はここを通す。
 */
export function spaceModel(
  space: Space,
  engine?: string | null,
  model?: string | null,
  effort?: string | null,
): ModelChoice {
  const allowed = space.engines.includes(engine as EngineId)
  return allowed ? resolveModel(engine, model, effort) : resolveModel()
}
