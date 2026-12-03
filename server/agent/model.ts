import { BadRequestError } from '../errors'
import type { Effort, EngineId } from '../../shared/types'
import { config } from '../config'
import { antigravity } from './antigravity'
import { claudeCode } from './claude-code'
import { ENGINES, isEffort, isEngineId } from './engines'
import type { AgentEvent, RunRequest } from './types'

export interface ModelChoice {
  engine: EngineId
  model: string
  /** 考える深さ。選べないモデルや、選んでいないときは null。 */
  effort: Effort | null
  label: string
}

const IMPLEMENTATIONS = { claude: claudeCode, antigravity } as const

/** エンジンごとの会話用の既定モデル。EngineId を増やすとここも型で迫られる。 */
function defaultModel(engine: EngineId): string {
  const models: Record<EngineId, string> = {
    claude: config.claudeModel,
    antigravity: config.antigravityModel,
  }
  return models[engine]
}

/**
 * 人が画面の前で待っていない呼び出し（目標の見回り、命名やタグ付け）を任せてよいか。
 * Antigravity は会話にだけ使う。消費者向けの契約で、無人で回す呼び出しは
 * 認められているか分からない（docs/202612-antigravity.md）。
 */
const UNATTENDED: Record<EngineId, boolean> = {
  claude: true,
  antigravity: false,
}

/**
 * 指定が無い、あるいは知らない組み合わせなら既定に落とす。
 * 深さは、そのモデルが選べるときだけ残す。モデルを変えて選べなくなったら落とす。
 */
export function resolveModel(
  engine?: string | null,
  model?: string | null,
  effort?: string | null,
): ModelChoice {
  const id: EngineId = isEngineId(engine) ? engine : config.defaultEngine
  const info = ENGINES.find((item) => item.id === id)!

  const chosen = info.models.find((item) => item.id === model)
  const modelId = chosen?.id ?? defaultModel(id)
  const known = chosen ?? info.models.find((item) => item.id === modelId)

  // エンジンごとに段の数が違う（Antigravity に max は無い）。そのエンジンの選択肢と照らす。
  const offered = isEffort(effort) && info.efforts?.some((item) => item.id === effort)
  const depth = known?.effort && offered ? (effort as Effort) : null
  const depthLabel = depth ? info.efforts?.find((item) => item.id === depth)?.label : undefined

  return {
    engine: id,
    model: modelId,
    effort: depth,
    label: `${info.label} / ${known?.label ?? modelId}${depthLabel ? ` · ${depthLabel}` : ''}`,
  }
}

/**
 * 命名やタグ付けのような裏方の仕事向け。エンジンはトピックのものを守り
 * （ログインしているのがどちらかだけ、ということもある）、モデルだけ軽いものにする。
 */
export function lightModel(engine?: string | null): ModelChoice {
  const id: EngineId = isEngineId(engine) && UNATTENDED[engine] ? engine : config.defaultEngine
  const models: Record<EngineId, string> = {
    claude: config.claudeLightModel,
    antigravity: config.antigravityModel,
  }
  return resolveModel(id, models[id])
}

/** 人が待っていない仕事に回すとき。任せられないエンジンなら既定のエンジンの既定に落とす。 */
export function unattendedModel(choice: ModelChoice): ModelChoice {
  return UNATTENDED[choice.engine] ? choice : resolveModel(config.defaultEngine)
}

/**
 * CLI に渡す深さ。トピックで選んでいなければ CLAUDE_EFFORT を使う（Claude Code だけ）。
 * 段の無いモデルには、既定も含めて渡さない。
 * 受け付けはするが効かず、かえって一文字目が遅れる回があった。
 */
function effortFor(choice: ModelChoice): string | undefined {
  if (choice.effort) return choice.effort
  if (choice.engine !== 'claude') return undefined
  const info = ENGINES.find((item) => item.id === choice.engine)
  const supports = info?.models.find((item) => item.id === choice.model)?.effort === true
  return supports && config.claudeEffort ? config.claudeEffort : undefined
}

export function runAgent(
  choice: ModelChoice,
  request: Omit<RunRequest, 'model'>,
): AsyncGenerator<AgentEvent> {
  const engine = IMPLEMENTATIONS[choice.engine]
  if (!engine) {
    throw new BadRequestError('選べないモデルです')
  }
  return engine.run({ ...request, model: choice.model, effort: effortFor(choice) })
}
