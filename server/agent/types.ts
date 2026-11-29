import type { EngineId } from '../../shared/types'

export type { EngineId }

export type AgentEvent =
  | { type: 'delta'; text: string }
  /** 道具を使い始めたところ。本文ではないので、集めるときは足さない。 */
  | { type: 'activity'; label: string }
  | { type: 'done'; text: string }

export interface RunRequest {
  /** 作業ディレクトリ。トピックのフォルダを渡す。 */
  cwd: string
  /** 会話の本体。履歴や添付画像のパスを含む。 */
  prompt: string
  /** 役割の指示。エンジンによって渡し方が違う。 */
  systemPrompt: string
  model: string
  /** Claude Code の --effort。無ければ CLI の既定。CLAUDE_EFFORT はここに入る前に足す。 */
  effort?: string
  signal?: AbortSignal
  /**
   * 読み取りの道具を足す（Grep や Glob）。Claude Code だけが見る。
   * 会話では使わない。ソースを探して読む診断のためのもの。
   */
  extraTools?: string[]
  /**
   * WebSearch / WebFetch を塞ぐ。渡した材料の中からだけ選ばせたい裏方の仕事向け。
   * 朝のニュースのまとめが、候補の外から記事を持ってこないようにする。
   */
  noWeb?: boolean
}

export interface Engine {
  id: EngineId
  /** 実行ファイルが見つからないときに投げる。 */
  run(request: RunRequest): AsyncGenerator<AgentEvent>
}
