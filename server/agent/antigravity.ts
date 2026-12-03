import { spawn } from 'node:child_process'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { config } from '../config'
import { antigravityActivity } from './activity'
import { childEnv, runProcess } from './process'
import type { AgentEvent, Engine, RunRequest } from './types'

/**
 * 道具を絞ったエージェント。既定のエージェントはヘッドレスでも承認を待たずにファイルを書き、
 * コマンドも走らせる（1.5.22 で確認）。frontmatter の tools に無い道具は使わせない。
 * ページを開く read_url_content は、ヘッドレスでは承認が通らず使われない。
 *
 * --agent はファイルのパスを受け付けず、~/.gemini/antigravity-cli/agents から名前で探す。
 * そこはログインと同じボリュームの中なので、イメージには焼かずに起動のたびに確かめて書く。
 */
const AGENTS = {
  kokuboke: ['read_file', 'search_web', 'read_url_content'],
  'kokuboke-noweb': ['read_file'],
} as const

type AgentName = keyof typeof AGENTS

function agentFile(name: AgentName): string {
  return [
    '---',
    `name: ${name}`,
    'description: kokuboke の会話。読むことと調べることだけをする。',
    'mainAgent: true',
    'subagent: false',
    `tools: [${AGENTS[name].join(', ')}]`,
    '---',
    '',
    `# ${name}`,
    '',
    '人格と役割は、会話の先頭に書いてある。',
    '',
  ].join('\n')
}

let agentsReady: Promise<void> | null = null

/** 一度書けば足りる。失敗したら次の起動でもう一度試す。 */
function ensureAgents(): Promise<void> {
  agentsReady ??= (async () => {
    const dir = path.join(os.homedir(), '.gemini', 'antigravity-cli', 'agents')
    await fs.mkdir(dir, { recursive: true })
    for (const name of Object.keys(AGENTS) as AgentName[]) {
      const file = path.join(dir, `${name}.md`)
      const body = agentFile(name)
      const current = await fs.readFile(file, 'utf8').catch(() => null)
      if (current !== body) await fs.writeFile(file, body)
    }
  })().catch((error: unknown) => {
    agentsReady = null
    throw error
  })
  return agentsReady
}

/**
 * 作業ディレクトリから DATA_DIR まで遡って AGENTS.md（人格）を集め、外側から並べる。
 * CLI が自分で読むのは作業ディレクトリから git のルートまでで、会話のフォルダの
 * 一段上にある人格には届かない（1.5.22 で確認）。
 */
async function personas(cwd: string): Promise<string[]> {
  const found: string[] = []
  let dir = path.resolve(cwd)
  while (true) {
    const rel = path.relative(config.dataDir, dir)
    if (rel.startsWith('..') || path.isAbsolute(rel)) break
    const text = await fs.readFile(path.join(dir, 'AGENTS.md'), 'utf8').catch(() => '')
    if (text.trim()) found.unshift(text.trim())
    if (rel === '') break
    dir = path.dirname(dir)
  }
  return found
}

/** 役割の指示を渡す引数が無いので、人格と一緒に本文の先頭に積む。 */
async function buildPrompt(request: RunRequest): Promise<string> {
  const persona = (await personas(request.cwd)).map((text) => `<persona>\n${text}\n</persona>\n\n`)
  return `${persona.join('')}<instructions>\n${request.systemPrompt}\n</instructions>\n\n${request.prompt}`
}

function args(request: RunRequest): string[] {
  const list = [
    // プロンプトは --input-format stream-json で標準入力から渡す。履歴を含んで長くなり、
    // 引数一つの上限（Linux は 128KB）を超えうるため。このとき -p は空で渡す。
    '--print',
    '',
    '--input-format',
    'stream-json',
    '--output-format',
    'stream-json',
    '--agent',
    request.noWeb ? 'kokuboke-noweb' : 'kokuboke',
    '--model',
    request.model,
  ]
  if (request.effort) list.push('--effort', request.effort)
  return list
}

/**
 * CLI は会話を一つずつ手元に残す（一回で 500KB ほど）。履歴はこちらの jsonl で
 * 持つので要らない。残すのをやめる指定は無いので、終わったら消す。待たない。
 */
function forget(conversationId: string): void {
  const child = spawn(config.antigravityBin, ['conversations', 'clean', '-y', conversationId], {
    stdio: 'ignore',
    env: childEnv(),
  })
  child.on('error', () => {})
  child.unref()
}

interface StepUpdate {
  state?: string
  step_type?: string
  text_delta?: string
  tool_name?: string
}

interface Result {
  conversation_id?: string
  status?: string
  response?: string
  error?: string
}

/** 道具を絞った自前のエージェントで起こす。人格は本文の先頭に積む。 */
export const antigravity: Engine = {
  id: 'antigravity',

  async *run(request: RunRequest): AsyncGenerator<AgentEvent> {
    await ensureAgents()
    const content = await buildPrompt(request)

    let finalText = ''
    let finished = false
    let error: string | null = null
    let conversationId = ''

    try {
      yield* runProcess({
        bin: config.antigravityBin,
        meta: { engine: 'antigravity', model: request.model, effort: request.effort ?? null },
        args: args(request),
        cwd: request.cwd,
        stdin: `${JSON.stringify({ event: 'user', message: { role: 'user', content } })}\n`,
        signal: request.signal,

        onLine(line, emit) {
          // 最初の行で拾っておく。中断や時間切れで result が来なくても、残った会話を消せる。
          if (line.event === 'init') {
            conversationId = String(line.conversation_id ?? '')
            return
          }
          if (line.event === 'step_update') {
            const step = line.step_update as StepUpdate
            // 本文は agent_response の text_delta だけ。つなぐと result の response と一致する。
            if (step.step_type === 'agent_response' && step.text_delta) {
              emit({ type: 'delta', text: step.text_delta })
              return
            }
            if (step.step_type === 'tool' && step.state === 'ACTIVE') {
              emit({ type: 'activity', label: antigravityActivity(step.tool_name ?? '') })
            }
            return
          }

          if (line.event === 'result') {
            const result = line.result as Result
            finished = true
            conversationId ||= result.conversation_id ?? ''
            if (result.status !== 'SUCCESS') {
              error = result.error || 'Antigravity がエラーを返しました'
              return
            }
            finalText = result.response ?? ''
          }
        },

        finalText: () => finalText,
        finished: () => finished,
        reportedError: () => error,
      })
    } finally {
      if (conversationId) forget(conversationId)
    }
  },
}
