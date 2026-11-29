#!/usr/bin/env node
/**
 * 手元から本番の管理 API を叩く。入口の Cloudflare Access はサービストークンで通る。
 *
 *   npm run prod -- status            動いている版と main のずれ
 *   npm run prod -- deploy            ビルドが済んでいるのを確かめてから更新を頼み、入れ替わるまで待つ
 *   npm run prod -- logs [件数] [語]  サーバーのログ（語を含む行だけに絞れる）
 *   npm run prod -- runs [件数]       CLI を走らせた記録
 *   npm run prod -- api <GET|POST|PUT> <パス> [JSON]
 *                                     そのほかの API。/api から始まるパス
 *
 * 鍵は .env ではなく .env.prod に置く。.env は手元の dev が読み、そこから起こす
 * Claude Code にも環境変数として渡るので、本番の鍵を混ぜない。
 *
 *   PROD_URL=https://…（無ければ .env の CAPACITOR_SERVER_URL）
 *   PROD_ADMIN_TOKEN=本番の ADMIN_TOKEN
 *   CF_ACCESS_CLIENT_ID=….access
 *   CF_ACCESS_CLIENT_SECRET=…
 */

import { spawnSync } from 'node:child_process'

for (const file of ['.env.prod', '.env']) {
  try {
    process.loadEnvFile(file)
  } catch {
    // 無ければ環境変数だけを見る。
  }
}

const REPO = process.env.GITHUB_REPO ?? 'YusukeKokubo/kokuboke'

function fail(message) {
  console.error(message)
  process.exit(1)
}

const base = (process.env.PROD_URL ?? process.env.CAPACITOR_SERVER_URL ?? '').replace(/\/+$/, '')
const adminToken = process.env.PROD_ADMIN_TOKEN ?? ''
const clientId = process.env.CF_ACCESS_CLIENT_ID ?? ''
const clientSecret = process.env.CF_ACCESS_CLIENT_SECRET ?? ''

if (!base) fail('.env.prod に PROD_URL を書いてください。')
if (!clientId || !clientSecret) fail('.env.prod に CF_ACCESS_CLIENT_ID と CF_ACCESS_CLIENT_SECRET を書いてください。')
if (!adminToken) fail('.env.prod に PROD_ADMIN_TOKEN（本番の ADMIN_TOKEN）を書いてください。')

async function call(method, path, body, { timeoutMs = 30_000 } = {}) {
  const res = await fetch(`${base}${path}`, {
    method,
    redirect: 'manual',
    signal: AbortSignal.timeout(timeoutMs),
    headers: {
      'cf-access-client-id': clientId,
      'cf-access-client-secret': clientSecret,
      'x-admin-token': adminToken,
      ...(body === undefined ? {} : { 'content-type': 'application/json' }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  // Access がトークンを通さないと、ログインの画面へ 302 で送られる。
  if (res.status >= 300 && res.status < 400) {
    fail(`Access に通されませんでした（${res.status}）。サービストークンと、アプリのポリシーに Service Auth があるかを確かめてください。`)
  }
  const text = await res.text()
  // トークンは届いたがポリシーが通さないと、Access 自身の 403 の画面が返る。
  if (res.status === 403 && text.includes('Cloudflare Access')) {
    fail('Access に 403 で止められました。アプリのポリシーに Service Auth（Include にこのサービストークン）が保存されているか、トークンの期限が切れていないかを確かめてください。')
  }
  let data = text
  try {
    data = text ? JSON.parse(text) : null
  } catch {
    // JSON でなければ本文のまま。
  }
  if (!res.ok) {
    const message = data && typeof data === 'object' && 'error' in data ? data.error : text.slice(0, 200)
    fail(`${method} ${path} が ${res.status} を返しました: ${message}`)
  }
  return data
}

const short = (sha) => (sha ? sha.slice(0, 7) : '-')

function printStatus(status) {
  console.log(`動いている版: ${short(status.commit)}  main: ${short(status.latest)}  遅れ: ${status.behind ?? '?'}`)
  for (const line of status.commits ?? []) console.log(`  - ${line}`)
  if (status.docsOnly) console.log('文書だけの差なので、イメージは作られていない。')
  if (status.composeChanged) console.log('docker-compose.yml が変わっている。NAS で sudo ./scripts/deploy.sh が要る。')
  if (status.error) console.log(`注意: ${status.error}`)
}

/** main の先頭のビルドが済んでいるか。公開リポジトリなので認証なしで聞ける。 */
async function buildOf(sha) {
  const res = await fetch(`https://api.github.com/repos/${REPO}/actions/runs?head_sha=${sha}&per_page=5`, {
    headers: { accept: 'application/vnd.github+json', 'user-agent': 'kokuboke-prod' },
    signal: AbortSignal.timeout(10_000),
  })
  if (!res.ok) return null
  const body = await res.json()
  return body.workflow_runs?.find((run) => run.name === 'build') ?? body.workflow_runs?.[0] ?? null
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

/** 手元が知っている main の先頭。git が無い・読めないときは null。 */
function localMain() {
  const out = spawnSync('git', ['rev-parse', 'origin/main'], { encoding: 'utf8' })
  return out.status === 0 ? out.stdout.trim() : null
}

async function deploy() {
  // push した直後は、GitHub の比較がまだ前の先頭を返すことがある。
  // そのまま進むと「追いついとる」と空振りするので、手元の origin/main に揃うまで少し待つ。
  const expected = localMain()
  let status = await call('GET', '/api/admin/status')
  for (let tries = 0; expected && status.latest && status.latest !== expected && tries < 9; tries++) {
    console.log(`GitHub がまだ ${short(status.latest)} を main と言うとる。${short(expected)} を待つ…`)
    await sleep(10_000)
    status = await call('GET', '/api/admin/status')
  }
  printStatus(status)
  if (!status.latest || status.behind === null) fail('main とのずれが分からないので、更新は頼まない。')
  if (status.behind === 0) return console.log('もう main に追いついとる。')
  if (status.docsOnly) return console.log('文書だけの差なので、入れ替えるイメージが無い。')
  if (!status.canUpdate) fail('本番に更新の引き金（WATCHTOWER_URL / WATCHTOWER_TOKEN）が無い。')

  // イメージがまだ出来ていないうちに頼むと、Watchtower は古いイメージのまま何もしない。
  // push の直後は、ビルドがまだ登録されていないことがある。少し待ってから諦める。
  for (let missing = 0; ; ) {
    const run = await buildOf(status.latest)
    if (!run) {
      if (++missing > 6) fail(`${short(status.latest)} のビルドが見つからない。`)
      console.log('ビルドが出てくるのを待っとる…')
      await sleep(10_000)
      continue
    }
    if (run.status === 'completed') {
      if (run.conclusion !== 'success') fail(`${short(status.latest)} のビルドが ${run.conclusion} で終わっとる: ${run.html_url}`)
      break
    }
    console.log(`ビルドを待っとる（${run.status}）…`)
    await sleep(15_000)
  }

  console.log('更新を頼む。')
  const result = await call('POST', '/api/admin/update', undefined, { timeoutMs: 60_000 }).catch((error) => {
    // 差し替えが始まると、返事の前にこちらがつながらなくなることがある。
    console.log(`返事は返らんかった（${error instanceof Error ? error.message : error}）。入れ替わりを待つ。`)
    return { replacing: true }
  })
  if (!result.replacing && result.summary && !result.summary.updated) {
    fail(`Watchtower は何も差し替えんかった: ${JSON.stringify(result.summary)}`)
  }

  const deadline = Date.now() + 5 * 60_000
  while (Date.now() < deadline) {
    await sleep(10_000)
    const now = await call('GET', '/api/admin/status').catch(() => null)
    if (!now) {
      console.log('まだつながらん…')
      continue
    }
    if (now.commit === status.latest) return console.log(`入れ替わった: ${short(now.commit)}`)
    console.log(`まだ ${short(now.commit)} のまま…`)
  }
  fail('5 分待っても入れ替わらんかった。NAS の Watchtower のログを見てください。')
}

const [command, ...args] = process.argv.slice(2)

switch (command) {
  case 'status':
    printStatus(await call('GET', '/api/admin/status'))
    break
  case 'deploy':
    await deploy()
    break
  case 'logs': {
    const limit = Number(args[0]) || 50
    const word = args[1]
    const { entries } = await call('GET', '/api/diagnostic/logs')
    const rows = word ? entries.filter((entry) => entry.text.includes(word)) : entries
    for (const entry of rows.slice(-limit)) console.log(`${entry.at} ${entry.level.padEnd(5)} ${entry.text}`)
    break
  }
  case 'runs': {
    const limit = Number(args[0]) || 20
    const { runs } = await call('GET', '/api/diagnostic/runs')
    for (const run of runs.slice(-limit)) {
      console.log(`${run.at} ${run.model} first=${run.firstMs ?? '-'}ms total=${run.totalMs}ms tools=${run.tools} ${run.exit}`)
    }
    break
  }
  case 'api': {
    const [method, path, json] = args
    if (!method || !path?.startsWith('/api/')) fail('使い方: npm run prod -- api <GET|POST|PUT> </api/…> [JSON]')
    const data = await call(method.toUpperCase(), path, json === undefined ? undefined : JSON.parse(json))
    console.log(typeof data === 'string' ? data : JSON.stringify(data, null, 2))
    break
  }
  default:
    fail('使い方: npm run prod -- <status|deploy|logs|runs|api> …（詳しくは scripts/prod.mjs の頭）')
}
