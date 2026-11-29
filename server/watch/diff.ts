import type { WatchItem } from '../../shared/types'
import type { KnownItem } from '../store/watch'

/** 前に見たときからの変わり目。 */
export type ChangeKind = 'new' | 'cheaper' | 'changed'

export interface Change {
  item: WatchItem
  kind: ChangeKind
  /** 前に見たときの覚え。新しく載ったものは null。 */
  previous: KnownItem | null
}

/** 一回に AI へ渡す数の上限。じゃらんの一覧は一ページ 30 件なので、たいてい収まる。 */
export const MAX_CHANGES = 40

function sameText(a: string, b: string): boolean {
  return a.replace(/\s+/g, ' ').trim() === b.replace(/\s+/g, ' ').trim()
}

/**
 * 判定にかけるものを選ぶ。
 * - 初めて見る（または 30 日見なかった）もの
 * - 値段があるものは、前より安くなったときだけ。口コミの件数やプランの並びは毎日のように変わるので見ない
 * - 値段の無いもの（素のページ）は、本文が変わったとき
 * 値上がりと、ページから消えたものは知らせない。
 */
export function changesOf(known: Record<string, KnownItem>, items: WatchItem[]): Change[] {
  const out: Change[] = []
  for (const item of items) {
    const previous = known[item.key] ?? null
    if (!previous) {
      out.push({ item, kind: 'new', previous })
      continue
    }
    if (item.price !== null && previous.price !== null) {
      if (item.price < previous.price) out.push({ item, kind: 'cheaper', previous })
      continue
    }
    if (item.price === null && previous.price === null && !sameText(item.detail, previous.detail)) {
      out.push({ item, kind: 'changed', previous })
    }
  }
  return out.slice(0, MAX_CHANGES)
}

/** 本文の行の出入り。素のページの変わり目を AI に見せる。並びの入れ替わりは数えない。 */
export function lineDiff(before: string, after: string): { added: string[]; removed: string[] } {
  const was = new Set(before.split('\n').map((line) => line.trim()).filter(Boolean))
  const now = new Set(after.split('\n').map((line) => line.trim()).filter(Boolean))
  return {
    added: [...now].filter((line) => !was.has(line)),
    removed: [...was].filter((line) => !now.has(line)),
  }
}
