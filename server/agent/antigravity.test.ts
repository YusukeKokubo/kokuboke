import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { after, describe, it } from 'node:test'
import { fileURLToPath } from 'node:url'

/**
 * agy が実際に吐いた出力（Web 検索を一回挟んだ回）を記録しておき、CLI の代わりに
 * それを流してエンジンを通しで動かす。記録の取り直しは
 * `--print '' --input-format stream-json --output-format stream-json` の出力を
 * そのまま保存するだけ。init の cwd と道具の一覧だけ均してある。
 */
const here = path.dirname(fileURLToPath(import.meta.url))
const fixtures = path.join(here, '__fixtures__', 'antigravity')

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'kokuboke-agy-'))
const dataDir = path.join(root, 'data')
const topic = path.join(dataDir, 'taro', 'topics', '26-12-03')
fs.mkdirSync(topic, { recursive: true })
fs.writeFileSync(path.join(dataDir, 'taro', 'AGENTS.md'), 'あなたは猫。\n')

// config は読み込んだ時点で環境変数を見るので、import より先に差し込む。
process.env.DATA_DIR = dataDir
process.env.USERS = 'taro'
process.env.ANTIGRAVITY_BIN = path.join(fixtures, 'replay.sh')
process.env.AGY_FIXTURE = path.join(fixtures, 'search.ndjson')
process.env.AGY_STDIN_OUT = path.join(root, 'stdin.json')
// エージェントの定義をホームに書くので、手元の ~/.gemini から引き離す。
process.env.HOME = root

const { antigravity } = await import('./antigravity')

after(() => fs.rmSync(root, { recursive: true, force: true }))

async function run() {
  const result = { streamed: '', saved: '', labels: [] as string[] }
  for await (const event of antigravity.run({
    cwd: topic,
    prompt: '今日の名古屋の天気は？',
    systemPrompt: '家族と話す。',
    model: 'gemini-4-neon',
  })) {
    if (event.type === 'delta') result.streamed += event.text
    else if (event.type === 'activity') result.labels.push(event.label)
    else result.saved = event.text
  }
  return result
}

describe('antigravity', () => {
  it('本文を流し、道具の札を出し、最後に同じ本文を残す', async () => {
    const result = await run()
    assert.match(result.saved, /^今日（12月3日）の名古屋は/)
    assert.equal(result.streamed, result.saved)
    assert.deepEqual(result.labels, ['ウェブで調べています'])
  })

  it('人格、役割、会話の順に積んで標準入力から渡す', async () => {
    await run()
    const line = JSON.parse(fs.readFileSync(process.env.AGY_STDIN_OUT!, 'utf8')) as {
      event: string
      message: { role: string; content: string }
    }
    assert.equal(line.event, 'user')
    assert.equal(
      line.message.content,
      '<persona>\nあなたは猫。\n</persona>\n\n<instructions>\n家族と話す。\n</instructions>\n\n今日の名古屋の天気は？',
    )
  })

  it('道具を絞ったエージェントをホームに書いておく', async () => {
    await run()
    const file = fs.readFileSync(path.join(root, '.gemini', 'antigravity-cli', 'agents', 'kokuboke.md'), 'utf8')
    assert.match(file, /^tools: \[read_file, search_web, read_url_content\]$/m)
  })
})
