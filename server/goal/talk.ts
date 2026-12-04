import type { Message } from '../../shared/types'
import { collectAgent, resolveModel, unattendedModel, unfence } from '../agent'
import { limiter } from '../agent/queue'
import { isQuiet } from '../lib/day'
import { notifyUser } from '../push/notify'
import { appendMessage, readAll } from '../store/log'
import { topicDir, type UserName } from '../store/paths'
import { AUTO_NAME_LAST, locate, readMeta, renameTopic } from '../store/topic'

/** 裏の仕事が、預かった会話に向けてやること。目標・アイデア・見張りで共通。 */

const PUSH_BODY_CHARS = 100

function topicPath(user: UserName, slug: string): string {
  return `/user/${encodeURIComponent(user)}/${slug}`
}

function firstLine(text: string): string {
  const line = text.split('\n').find((row) => row.trim()) ?? text
  return [...line.replace(/[#*_`>|]/g, '').trim()].slice(0, PUSH_BODY_CHARS).join('')
}

/**
 * 会話のモデルで CLI を回す。作業ディレクトリは会話のフォルダで、人格の AGENTS.md は親から読む。
 * 材料を全部渡す仕事（見張りの判定）は web を塞ぐ。
 */
export async function runAgent(
  user: UserName,
  slug: string,
  prompt: string,
  options: { systemPrompt: string; timeoutMs: number; web?: boolean },
): Promise<string> {
  const release = await limiter.acquireWhenFree(user)
  try {
    const folder = await locate(user, slug)
    const meta = await readMeta(user, folder)
    return unfence(
      await collectAgent(unattendedModel(resolveModel(meta.engine, meta.model, meta.effort)), {
        cwd: topicDir(user, folder),
        prompt,
        systemPrompt: options.systemPrompt,
        signal: AbortSignal.timeout(options.timeoutMs),
        noWeb: options.web === false,
      }),
    )
  } finally {
    release()
  }
}

/** あなた（AI）の発言として会話に積む。名前を変えるとフォルダが変わるので、書く直前に探す。 */
export async function say(user: UserName, slug: string, text: string, at = new Date().toISOString()): Promise<void> {
  const message: Message = { id: crypto.randomUUID(), role: 'assistant', text, images: [], at }
  await appendMessage(user, await locate(user, slug), message)
}

/** 端末へ知らせる。仕事が長引いて夜に入ったら鳴らさない（中身は会話に残っている）。 */
export async function tell(user: UserName, slug: string, text: string): Promise<void> {
  if (isQuiet(new Date())) {
    console.log(`[goal] ${user} の ${slug} は夜に入ったので知らせない`)
    return
  }
  const folder = await locate(user, slug)
  const meta = await readMeta(user, folder)
  const sent = await notifyUser({ recipient: user, title: meta.name || '目標', body: firstLine(text), path: topicPath(user, slug) })
  console.log(`[goal] ${user} に「${meta.name}」を知らせた（端末 ${sent}）`)
}

/** 預かったときに付ける仮の名前。本人の最初の言葉の頭。 */
export function provisionalName(text: string): string {
  const line = text.split('\n')[0]!.trim()
  return [...line].length > 20 ? `${[...line].slice(0, 20).join('')}…` : line
}

/**
 * AI の付けた名前にする。名前が仮のまま（本人の最初の言葉の頭）のときだけ。
 * 人が直した名前と、前に付けた名前は残す。
 */
export async function nameIfProvisional(user: UserName, slug: string, name: string): Promise<void> {
  if (!name) return
  const folder = await locate(user, slug)
  const first = (await readAll(user, folder)).find((message) => message.role === 'user')
  const meta = await readMeta(user, folder)
  if (!first || meta.name !== provisionalName(first.text)) return
  await renameTopic(user, slug, { name, autoAt: AUTO_NAME_LAST }).catch((error) =>
    console.error(`[goal] ${user} の ${slug} に名前を付けられませんでした`, error),
  )
}
