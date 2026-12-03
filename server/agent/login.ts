import { execFile, spawn, type ChildProcess } from 'node:child_process'
import type { EngineId, EngineLogin } from '../../shared/types'
import { config } from '../config'
import { childEnv } from './process'

/**
 * CLI のログインを管理画面から通す。CLI はブラウザを開けないときは認証の URL を
 * 出して待つ。Claude Code は戻り先のページに出るコードを貼って返すまで終わらない。
 * 手元で返事を受け取る口を開く作りではないので、URL はどの端末で開いてもよい。
 *
 * 手続きはエンジンごとに一つだけ持つ。途中でもう一度頼まれたら、同じ URL を返す。
 */

type Flow = EngineLogin['flow']

interface LoginSpec {
  /** ログインを起こすコマンド。 */
  login(): { bin: string; args: string[] }
  /** ログインしているかを聞くコマンド。 */
  status(): { bin: string; args: string[] }
  /** ブラウザを開かせないための足し分。 */
  env: Record<string, string>
  /** 認証のあとにコードを貼って返すか。 */
  needsCode: boolean
  /** 貼ったコードのあとに送る改行。端末越しに渡すエンジンは Enter キーの \r。 */
  enter: string
  /** 認証の URL。端末の包みを剥がした（plain を通した）あとの出力から拾う。 */
  url: RegExp
  /** 入力を促す文句。貼ったあとの知らせや失敗の文言に混ざるので落とす。 */
  prompt: RegExp
  /** status の標準出力から、ログインしていればアカウントを返す。 */
  account(stdout: string): string | null
}

function parseJson(text: string): Record<string, unknown> | null {
  try {
    return JSON.parse(text) as Record<string, unknown>
  } catch {
    return null
  }
}

/** 引数をシェルの一語にする。script -c は文字列を sh に渡すため。 */
function shellWord(word: string): string {
  return `'${word.replaceAll("'", "'\\''")}'`
}

/**
 * 擬似端末の中で起こす。標準入力が端末でないと、agy は認証の URL を出さずに
 * 標準入力を読み切るまで待ち、最後に「Run 'antigravity' to log in」で終わる。
 * script は util-linux（イメージの bsdutils）と macOS で引数の並びが違う。
 */
function inTerminal(bin: string, args: string[]): { bin: string; args: string[] } {
  if (process.platform === 'darwin') return { bin: 'script', args: ['-q', '/dev/null', bin, ...args] }
  return { bin: 'script', args: ['-qfec', [bin, ...args].map(shellWord).join(' '), '/dev/null'] }
}

/** usage の JSON から、Gemini の残りを一行にする。 */
function geminiQuota(usage: Record<string, unknown>): string {
  const data = (usage.command as { data?: { groups?: unknown } } | undefined)?.data
  const groups = Array.isArray(data?.groups) ? (data.groups as Array<Record<string, unknown>>) : []
  const gemini = groups.find((group) => group.name === 'Gemini Models')
  const buckets = Array.isArray(gemini?.buckets) ? (gemini.buckets as Array<Record<string, unknown>>) : []
  const left = (window: string) => {
    const fraction = buckets.find((bucket) => bucket.window === window)?.remaining_fraction
    return typeof fraction === 'number' ? `${Math.round(fraction * 100)}%` : '?'
  }
  return `Google アカウント（Gemini の残り 週 ${left('weekly')}・5 時間 ${left('5h')}）`
}

const SPECS: Record<EngineId, LoginSpec> = {
  /**
   * 「If the browser didn't open, visit: https://claude.com/cai/oauth/authorize?…」
   * と出してから「Paste code here if prompted >」で標準入力を待つ（2.1.281 で確認）。
   * 戻り先は platform.claude.com のページで、そこに出るコードを貼る。
   * URL は端末のリンク（OSC 8）に包まれて二度出るので、包みを剥がしてから拾う。
   * BROWSER を何もしないコマンドにしておくと、開こうとして止まることもない。
   * auth status は JSON が既定で、loggedIn と email を返す。
   */
  claude: {
    login: () => ({ bin: config.claudeBin, args: ['auth', 'login'] }),
    status: () => ({ bin: config.claudeBin, args: ['auth', 'status', '--json'] }),
    env: { BROWSER: 'true' },
    needsCode: true,
    enter: '\n',
    url: /https:\/\/\S*oauth\/authorize\?\S+/,
    prompt: /Paste code here if prompted >/g,
    account: (stdout) => {
      const s = parseJson(stdout)
      return s?.loggedIn === true ? String(s.email ?? '（アカウント不明）') : null
    },
  },
  /**
   * ログインのサブコマンドは無い。ログインしていないまま -p で起こすと
   * 「Please visit the URL to log in:」の次の行に accounts.google.com の URL を出し、
   * 「Or, paste the authorization code here and press Enter:」で待つ（1.5.22 で確認）。
   * 戻り先は antigravity.google のページで、そこに出るコードを貼る。待つのは 60 秒きり。
   * 済むとそのまま頼みごとに答えて終わるので、短い頼みにしておく。
   * usage は、ログインしていれば JSON（アカウントは出ない）、していなければ code 1 で終わる。
   */
  antigravity: {
    login: () => inTerminal(config.antigravityBin, ['-p', 'Reply with OK only.']),
    status: () => ({ bin: config.antigravityBin, args: ['usage', '--output-format', 'json'] }),
    env: {},
    needsCode: true,
    enter: '\r',
    url: /https:\/\/accounts\.google\.com\/o\/oauth2\/auth\?\S+/,
    prompt: /Or, paste the authorization code here and press Enter:|Waiting for authentication \(timeout \d+s\)\.\.\./g,
    account: (stdout) => {
      const s = parseJson(stdout)
      return s?.status === 'SUCCESS' ? geminiQuota(s) : null
    },
  },
}

/** URL が出るまでの上限。起動に 10 秒前後かかる機械もある。 */
const URL_WAIT_MS = 60_000

/** 認証を待つ上限。開き忘れたまま CLI を残し続けない。 */
const LOGIN_WAIT_MS = 10 * 60_000

interface State {
  flow: Flow
  child: ChildProcess | null
  /** コードを貼ったあとに届いた出力。貼るたびに空に戻す。 */
  afterCode: string | null
  /** 最後に貼ったコード。端末越しだと貼った分がそのまま返ってくるので、知らせから落とす。 */
  code: string
}

const states: Record<EngineId, State> = {
  claude: { flow: { phase: 'idle' }, child: null, afterCode: null, code: '' },
  antigravity: { flow: { phase: 'idle' }, child: null, afterCode: null, code: '' },
}

/** 端末の色付けやリンクの包み（OSC 8）を落とす。 */
function plain(output: string): string {
  return (
    output
      // eslint-disable-next-line no-control-regex
      .replace(/\x1b\][^\x07\x1b]*(\x07|\x1b\\)/g, '')
      // eslint-disable-next-line no-control-regex
      .replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '')
  )
}

/** 失敗したときに出す分。CLI は最後の一行に理由を書く。 */
function tail(engine: EngineId, output: string): string {
  const lines = plain(output).replace(SPECS[engine].prompt, '').split('\n').map((line) => line.trim())
  return lines.filter(Boolean).at(-1) ?? ''
}

async function readAccount(engine: EngineId): Promise<{ installed: boolean; account: string | null }> {
  const spec = SPECS[engine]
  const { bin, args } = spec.status()
  return new Promise((resolve) => {
    execFile(bin, args, { env: childEnv(), timeout: 30_000 }, (error, stdout) => {
      if ((error as NodeJS.ErrnoException | null)?.code === 'ENOENT') {
        resolve({ installed: false, account: null })
        return
      }
      resolve({ installed: true, account: spec.account(stdout) })
    })
  })
}

export async function engineLogin(engine: EngineId): Promise<EngineLogin> {
  return { engine, ...(await readAccount(engine)), flow: states[engine].flow }
}

/**
 * ログインを始めて、URL が出たところで返す。
 * 返したあとも CLI は裏で待ち続け、認証が済めば（コードが要るエンジンは貼られれば）終わる。
 */
export function startLogin(engine: EngineId): Promise<Flow> {
  const spec = SPECS[engine]
  const state = states[engine]
  if (state.flow.phase === 'waiting' && state.child) return Promise.resolve(state.flow)

  return new Promise((resolve) => {
    let output = ''
    let settled = false
    const settle = (next: Flow) => {
      state.flow = next
      if (settled) return
      settled = true
      resolve(next)
    }

    state.afterCode = null
    const command = spec.login()
    const proc = spawn(command.bin, command.args, {
      env: childEnv(spec.env),
      // コードを貼るエンジンのために、標準入力は開けたままにしておく。
      stdio: ['pipe', 'pipe', 'pipe'],
    })
    state.child = proc

    const giveUp = (message: string) => {
      settle({ phase: 'failed', message })
      proc.kill('SIGTERM')
    }
    const urlTimer = setTimeout(() => giveUp('ログインの URL が出てきませんでした'), URL_WAIT_MS)
    const loginTimer = setTimeout(
      () => giveUp('認証を待ちきれませんでした。もう一度ログインを押してください'),
      LOGIN_WAIT_MS,
    )

    const onData = (chunk: Buffer) => {
      // 上限を設けないと、暴走時にメモリを持っていかれる。
      if (output.length < 16_000) output += chunk.toString('utf8')
      if (state.flow.phase === 'waiting') {
        // 貼ったコードの形が違うと「Invalid code. …」と言って、終わらずにまた待つ。
        // 画面が黙ったままにならないよう、言われたことをそのまま添える。
        if (state.afterCode !== null) {
          state.afterCode += chunk.toString('utf8')
          const notice = plain(state.afterCode).replace(spec.prompt, '').replace(state.code, '').trim()
          if (notice) state.flow = { ...state.flow, notice }
        }
        return
      }
      const url = spec.url.exec(plain(output))?.[0]
      if (url) {
        clearTimeout(urlTimer)
        settle({ phase: 'waiting', url, needsCode: spec.needsCode })
      }
    }
    proc.stdout.on('data', onData)
    proc.stderr.on('data', onData)
    // 貼る前に CLI が終わると、書き込みが EPIPE で落ちる。close の方で拾う。
    proc.stdin.on('error', () => {})

    proc.on('error', (error) => {
      clearTimeout(urlTimer)
      clearTimeout(loginTimer)
      state.child = null
      settle({ phase: 'failed', message: `${command.bin} を起動できませんでした: ${error.message}` })
    })

    proc.on('close', (code) => {
      clearTimeout(urlTimer)
      clearTimeout(loginTimer)
      if (state.child === proc) state.child = null
      if (state.flow.phase === 'failed') return

      if (code === 0) {
        console.log(`[login:${engine}] ログインしました`)
        settle({ phase: 'idle' })
        return
      }
      console.error(`[login:${engine}]`, code, tail(engine, output))
      settle({ phase: 'failed', message: tail(engine, output) || `ログインが終わりませんでした (code ${code})` })
    })
  })
}

/** 認証のあとに出たコードを、待っている CLI に渡す。 */
export function submitLoginCode(engine: EngineId, code: string): boolean {
  const state = states[engine]
  if (state.flow.phase !== 'waiting' || !state.child?.stdin?.writable) return false
  state.afterCode = ''
  state.code = code.trim()
  state.flow = { ...state.flow, notice: undefined }
  state.child.stdin.write(`${state.code}${SPECS[engine].enter}`)
  return true
}
