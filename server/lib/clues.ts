import type { Message } from '../../shared/types'
import { renderHistory } from '../agent/prompt'
import { listPlans } from '../store/goal'
import { readAll } from '../store/log'
import type { UserName } from '../store/paths'
import { listTags } from '../store/tag'
import { listTopics, resolveTopic } from '../store/topic'
import { readProfile } from '../store/user'

/** 中身まで渡す直近の会話の数と、一つから渡す終わりのやり取りの数・一発言の長さ。 */
const RECENT_CONVERSATIONS = 3
const RECENT_MESSAGES = 6
const RECENT_MESSAGE_CHARS = 300

const WEEK_MS = 7 * 24 * 60 * 60 * 1000

export interface RecentConversation {
  name: string
  /** 会話の終わりの数往復。長い発言は切り詰めてある。 */
  messages: Message[]
}

/** 本人が何を気にしているかの手がかり。裏方の仕事がプロンプトに添える。 */
export interface Clues {
  profile: string
  tags: { name: string; group: string }[]
  /** この一週間の会話の見出し。 */
  recentNames: string[]
  /** 直近の会話の中身。いちばん強い手がかり。 */
  recent: RecentConversation[]
}

export async function cluesOf(user: UserName, now: Date): Promise<Clues> {
  const since = now.getTime() - WEEK_MS
  const topics = await listTopics(user)
  const recentNames = topics
    .filter((topic) => topic.name && new Date(topic.lastMessageAt ?? topic.createdAt).getTime() >= since)
    .slice(0, 20)
    .map((topic) => topic.name)

  // 見出しだけでは何が気になっているのか分からず、話題が外れやすかった。終わりのやり取りも渡す。
  // 目標とアイデアの会話は外す。AI が進めるたびに新しくなり、AI の書いた教材や表で枠が埋まる（見出しは残す）。
  const planned = new Set((await listPlans(user)).map((row) => row.topic.slug))
  const recent: RecentConversation[] = []
  const picked = topics
    .filter((topic) => !planned.has(topic.slug))
    .filter((topic) => topic.lastMessageAt && new Date(topic.lastMessageAt).getTime() >= since)
    .slice(0, RECENT_CONVERSATIONS)
  for (const topic of picked) {
    const found = await resolveTopic(user, topic.slug)
    if (!found) continue
    const messages = (await readAll(user, found.folder)).slice(-RECENT_MESSAGES).map((m) => {
      const chars = [...m.text]
      return chars.length > RECENT_MESSAGE_CHARS ? { ...m, text: `${chars.slice(0, RECENT_MESSAGE_CHARS).join('')}…` } : m
    })
    if (messages.length > 0) recent.push({ name: topic.name || '（名前なし）', messages })
  }

  return {
    profile: await readProfile(user),
    tags: (await listTags(user)).map((tag) => ({ name: tag.name, group: tag.group })),
    recentNames,
    recent,
  }
}

export function renderClues(clues: Clues): string[] {
  const parts: string[] = []
  if (clues.profile.trim()) parts.push(`<profile>\n${clues.profile.trim()}\n</profile>`)
  if (clues.tags.length > 0) {
    const lines = clues.tags.map((tag) => `- ${tag.name}${tag.group ? `（${tag.group}）` : ''}`)
    parts.push(`<tags>\n${lines.join('\n')}\n</tags>`)
  }
  if (clues.recentNames.length > 0) {
    parts.push(`<recent_topics>\n${clues.recentNames.map((name) => `- ${name}`).join('\n')}\n</recent_topics>`)
  }
  if (clues.recent.length > 0) {
    const blocks = clues.recent.map(
      (conversation) => `<conversation name="${conversation.name}">\n${renderHistory(conversation.messages)}\n</conversation>`,
    )
    parts.push(`<recent_conversations>\n${blocks.join('\n\n')}\n</recent_conversations>`)
  }
  return parts
}
