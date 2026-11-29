import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import type { Watch, WatchItem } from '../../shared/types'
import type { KnownItem } from '../store/watch'
import { changesOf, lineDiff } from './diff'
import { parseJudge } from './jobs'

function item(key: string, price: number | null, detail = ''): WatchItem {
  return { key, title: `宿${key}`, url: `https://example.com/${key}`, price, priceLabel: price ? `${price}円` : '', detail, image: null }
}

function known(price: number | null, detail = ''): KnownItem {
  return { title: '', price, detail, seenAt: '2026-11-28T00:00:00.000Z' }
}

describe('変わり目', () => {
  it('初めて見たもの、値下がりしたものだけを拾う', () => {
    const changes = changesOf({ a: known(20000), b: known(20000), c: known(20000) }, [
      item('a', 18000),
      item('b', 21000),
      item('c', 20000, '口コミが増えた'),
      item('d', 30000),
    ])
    assert.deepEqual(
      changes.map((change) => [change.item.key, change.kind]),
      [
        ['a', 'cheaper'],
        ['d', 'new'],
      ],
    )
  })

  it('値段の無いものは本文の変わり目で拾う。空白の違いは数えない', () => {
    assert.equal(changesOf({ page: known(null, 'A\nB') }, [item('page', null, 'A\n B ')]).length, 0)
    assert.equal(changesOf({ page: known(null, 'A\nB') }, [item('page', null, 'A\nC')])[0]!.kind, 'changed')
  })

  it('行の出入りを返す', () => {
    assert.deepEqual(lineDiff('A\nB\nC', 'C\nA\nD'), { added: ['D'], removed: ['B'] })
  })
})

describe('AI の返事', () => {
  const watch: Watch = {
    id: 'w1',
    name: '熱海',
    url: 'https://www.jalan.net/',
    condition: '安い宿',
    everyHours: 12,
    enabled: true,
    createdAt: '',
  }
  const changes = changesOf({ a: known(20000) }, [item('a', 18000), item('b', 9000)])
  const now = new Date('2026-11-29T09:00:00+09:00')

  it('番号から引き直す。知らない番号と重なりは落とす', () => {
    const raw = '前置き {"hits":[{"n":2,"reason":"相場の半値"},{"n":2},{"n":9},{"n":1,"reason":"2000円下がった"}],"headline":"宿b が 9,000円"} 後書き'
    const hit = parseJudge(raw, changes, watch, now)!
    assert.equal(hit.headline, '宿b が 9,000円')
    assert.deepEqual(
      hit.items.map((row) => [row.key, row.price, row.previousPrice, row.reason]),
      [
        ['b', 9000, null, '相場の半値'],
        ['a', 18000, 20000, '2000円下がった'],
      ],
    )
  })

  it('一つも選ばれなければ null', () => {
    assert.equal(parseJudge('{"hits":[],"headline":""}', changes, watch, now), null)
    assert.equal(parseJudge('読めない', changes, watch, now), null)
  })

  it('見出しが無ければ一件目の名前で作る', () => {
    assert.equal(parseJudge('{"hits":[{"n":1},{"n":2}]}', changes, watch, now)!.headline, '宿aほか 1 件')
  })
})
