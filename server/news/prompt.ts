import type { NewsInterest, NewsShelf } from '../../shared/types'
import { renderHistory } from '../agent/prompt'
import type { RecentConversation } from '../diary/prompt'
import { MAX_CARDS, MIN_CARDS, type Candidate, type InterestStats } from './pick'

/** 本人の手がかり。日記の問いかけと同じものを渡す。 */
export interface Clues {
  profile: string
  tags: { name: string; group: string }[]
  recentNames: string[]
  recent: RecentConversation[]
}

function renderClues(clues: Clues): string[] {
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

function renderInterests(interests: NewsInterest[], stats?: Map<string, InterestStats>): string {
  return interests
    .map((interest) => {
      const head = `- id=${interest.id} ${interest.name}（重み ${interest.weight}${interest.trial ? '・様子見' : ''}）検索語: ${interest.queries.join(' / ')}`
      const row = stats?.get(interest.id)
      if (!stats) return head
      if (!row) return `${head}\n  この一週間: 開いた棚には出ていない`
      return `${head}\n  この一週間: 出した ${row.shown} / 開いた ${row.opened} / もっと ${row.more} / もういい ${row.less} / 話した ${row.talked}`
    })
    .join('\n')
}

export function newsSystemPrompt(user: string): string {
  return `あなたは家族向けのチャットアプリの中で、「${user}」さんに毎朝届けるニュースのまとめを作る係です。

- 返すのは指定された JSON 一つだけです。前置き、説明、作業の報告は書きません。
- 材料はこちらが渡すものだけです。ファイルを探したり、Web を調べたりはしません。
- ファイルの作成・編集・削除はしません。`
}

/** 初回の帳面の種。会話の手がかりから関心を見立てる。 */
export function seedPrompt(clues: Clues): string {
  const parts = renderClues(clues)
  parts.push(`上は本人の覚え書きと、最近の会話の手がかりです。
毎朝のニュースのまとめに使う「関心の帳面」の最初の見立てを作ってください。

- 関心は 8〜15 個。手がかりにはっきり出ているものほど重み（weight, 0〜1）を高くします。
- 一つの関心に、Google ニュースで引く検索語（queries）を 1〜3 個付けます。
  ニュースの見出しに出てきそうな、短くて具体的な語にします。「趣味」「生活」のような広すぎる語は使いません。
- 手がかりが薄いけれど好きそうなものは、trial を true にして重み 0.2〜0.3 で入れます。2〜3 個まで。
- 誰にでも当てはまる季節の話、芸能のうわさ、事件・事故は関心にしません。

次の形の JSON だけを返してください。
{"interests":[{"name":"電動アシスト自転車","queries":["電動アシスト自転車","e-bike 新型"],"weight":0.8,"trial":false}]}`)
  return parts.join('\n\n')
}

function renderCandidates(candidates: Candidate[]): string {
  return candidates
    .map((candidate) => {
      const head = `[${candidate.n}] (${candidate.fromName}${candidate.trial ? '・様子見' : ''}) ${candidate.title} — ${candidate.source}`
      return candidate.excerpt ? `${head}\n    ${candidate.excerpt}` : head
    })
    .join('\n')
}

/** 今朝の棚。候補の番号だけで選ばせる。 */
export function pickPrompt(input: { now: string; clues: Clues; interests: NewsInterest[]; candidates: Candidate[] }): string {
  const parts = renderClues(input.clues)
  parts.push(`<interests>\n${renderInterests(input.interests)}\n</interests>`)
  parts.push(`<candidates>\n${renderCandidates(input.candidates)}\n</candidates>`)
  parts.push(`いまは ${input.now} です。<candidates> から、今朝のまとめに載せる記事を選んでください。

- ${MIN_CARDS}〜${MAX_CARDS} 本選びます。良いものが少なければ少なくてかまいません。無理に数を埋めません。
- 重みの高い関心と、<recent_conversations> の話にそのままつながる記事を優先します。
- 同じ出来事を別の媒体が書いたものは一本だけにします。
- 1〜2 本は探りの枠にします。様子見の関心や、帳面の外だけれど本人が好きそうな記事を選び、explore を true にします。
- 誰にでも当てはまる季節の話、芸能のうわさ、事件・事故、ランキングやまとめ記事、宣伝やセールの告知は選びません。
- group は並べる見出しです。関心の名前か、それに近い短い語にします。同じ group の記事は並べて出します。
- reason は、なぜ本人向けに選んだかの一言です。40 字くらいまでの、くだけた話し言葉で書きます（です・ます にしない）。
  どの会話や関心のどこにつながるかを具体的に書きます（「この前話しとった新東名の続き。厚木の区間が開いたって」）。
  「〜への関心に近い」「〜の候補になりそう」のような、どの記事にも言える言い方はしません。記事の言い換えにもしません。
  具体的なつながりが書けない記事は、そもそも選びません。探りの枠だけは、なぜ好きそうかを書けば足ります。
- 載せる順に並べます。いちばん上の一本が朝の通知に出ます。

次の形の JSON だけを返してください。n は <candidates> の番号です。
{"cards":[{"n":12,"group":"電動アシスト自転車","reason":"この前話していた軽い車体の続報","explore":false}]}`)
  return parts.join('\n\n')
}

function renderShelves(shelves: NewsShelf[]): string {
  return shelves
    .filter((shelf) => shelf.viewedAt)
    .map((shelf) => {
      const lines = shelf.cards.map((card) => {
        const marks = [
          card.talkedTopic ? '話した' : '',
          card.reaction === 'more' ? 'もっと' : '',
          card.reaction === 'less' ? 'もういい' : '',
          card.openedAt ? '開いた' : '',
        ].filter(Boolean)
        return `- ${card.explore ? '[探り] ' : ''}${card.title}（${card.group}）${marks.length > 0 ? ` → ${marks.join('・')}` : ' → 反応なし'}`
      })
      return `<day date="${shelf.date}">\n${lines.join('\n')}\n</day>`
    })
    .join('\n\n')
}

/** 日曜の直し。一週間の反応から帳面を育てる。 */
export function evolvePrompt(input: {
  clues: Clues
  interests: NewsInterest[]
  stats: Map<string, InterestStats>
  shelves: NewsShelf[]
}): string {
  const parts = renderClues(input.clues)
  parts.push(`<interests>\n${renderInterests(input.interests, input.stats)}\n</interests>`)
  const shelves = renderShelves(input.shelves)
  if (shelves) parts.push(`<shelves>\n${shelves}\n</shelves>`)
  parts.push(`<interests> は毎朝のニュースのまとめに使っている関心の帳面です。
<shelves> はこの一週間に本人が開いた朝のまとめと、それぞれへの反応です（開かなかった日は入っていません）。
これを読んで、帳面の直しを出してください。

- 反応の強さは、話した ＞ もっと ＞ 開いた ＞ 反応なし の順です。もういい は外れの合図です。
- よく反応した関心は重みを上げ、反応の無い関心は少しずつ下げます。一度に動かすのは 0.2 までにします。
- 様子見（trial）の関心に強い反応（話した・もっと）があれば、trial を false にします。
- 「もういい」が続いた関心や、重みが 0.1 を割った関心は消します。
- <recent_conversations> に新しく出てきた話題は、様子見（trial を true、重み 0.2〜0.3）で足します。
- 記事が引けていない様子なら、検索語（queries）を直します。
- 直すことが無ければ、空の配列を返します。無理に出さないでください。
- reason は本人が帳面で読む一言です。「もっとを 2 回押した」のように根拠を書きます。

次の形の JSON だけを返してください。id は <interests> の id です。
{"changes":[{"type":"update","id":"a1b2c3d4","weight":0.7,"reason":"三回開いて、もっとも押した"},{"type":"update","id":"e5f6a7b8","trial":false,"reason":"探りで出した記事から会話を始めた"},{"type":"remove","id":"c9d0e1f2","reason":"もういいが二回続いた"},{"type":"add","name":"キャンプ","queries":["キャンプ 新製品"],"weight":0.3,"trial":true,"reason":"この前の会話に出てきた"}]}`)
  return parts.join('\n\n')
}
