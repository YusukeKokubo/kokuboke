import type { Effort, EngineId, EngineInfo } from '../../shared/types'

/**
 * 画面に出す選択肢。エンジンを足すときは `EngineId` とここを一緒に直す。
 *
 * 向こうの一覧は入れ替わりが早い。ここに無い id をトピックが持っていても
 * resolveModel が既定に落とすので落ちはしないが、黙って別のモデルになる。
 * 消すときは data の下で使われていないかを見てから消す。
 *
 * ここでは config を読まない。config がこのファイルを読むため（循環になる）。
 */
export const ENGINES: EngineInfo[] = [
  {
    id: 'claude',
    label: 'Claude Code',
    note: 'AGENTS.md をそのまま読む。',
    models: [
      { id: 'claude-opus-5-5', label: 'Opus 5.5', effort: true },
      { id: 'claude-sonnet-5-5', label: 'Sonnet 5.5', effort: true },
      { id: 'claude-haiku-5-5', label: 'Haiku 5.5', effort: true },
    ],
    efforts: [
      { id: 'low', label: '浅め' },
      { id: 'medium', label: 'ふつう' },
      { id: 'high', label: '深め' },
      { id: 'xhigh', label: 'もっと深く' },
      { id: 'max', label: 'いちばん深く' },
    ],
  },
  /**
   * Google AI Pro の契約で使う。選べるのは ANTIGRAVITY_USERS に書いた人の個人スペースだけ
   * （規約が一つの契約を何人かで分けるのを禁じているため。docs/202612-antigravity.md）。
   * Carbon は AI Pro では使えないので載せない。深さは Neon と Hydrogen に共通の四段まで。
   */
  {
    id: 'antigravity',
    label: 'Antigravity',
    note: 'Gemini で答える。Web は検索だけで、ページは開かない。',
    models: [
      { id: 'gemini-4-neon', label: 'Gemini 4 Neon', effort: true },
      { id: 'gemini-4-hydrogen', label: 'Gemini 4 Hydrogen', effort: true },
    ],
    efforts: [
      { id: 'low', label: '浅め' },
      { id: 'medium', label: 'ふつう' },
      { id: 'high', label: '深め' },
      { id: 'xhigh', label: 'もっと深く' },
    ],
  },
]

export function isEngineId(value: unknown): value is EngineId {
  return typeof value === 'string' && ENGINES.some((engine) => engine.id === value)
}

/** Claude Code の --effort に渡せる値。config もここから引く。 */
export const EFFORTS: readonly Effort[] = ['low', 'medium', 'high', 'xhigh', 'max']

export function isEffort(value: unknown): value is Effort {
  return typeof value === 'string' && (EFFORTS as readonly string[]).includes(value)
}
