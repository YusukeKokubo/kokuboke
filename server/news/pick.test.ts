import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import type { NewsInterests, NewsShelf } from '../../shared/types'

process.env.USERS = process.env.USERS || 'taro'

const { applyChanges, buildCandidates, interestStats, parsePick, revertRevision, seenOf, titleKey } = await import('./pick')

const NOW = new Date('2026-11-29T05:00:00Z')

function item(title: string, url: string, hoursAgo = 2) {
  return {
    title,
    url,
    source: '媒体',
    publishedAt: new Date(NOW.getTime() - hoursAgo * 3600 * 1000).toISOString(),
    excerpt: null,
  }
}

describe('buildCandidates', () => {
  it('古いもの・日付の無いもの・前に出したもの・同じ見出しを落とし、通し番号を振る', () => {
    const candidates = buildCandidates(
      [
        {
          from: 'a',
          fromName: '自転車',
          trial: false,
          kind: 'query',
          items: [
            item('新型が出た', 'https://x/1'),
            item('古い話', 'https://x/2', 72),
            { ...item('日付なし', 'https://x/3'), publishedAt: null },
            item('前に出した', 'https://x/4'),
          ],
        },
        {
          from: 'b',
          fromName: 'RSS',
          trial: true,
          kind: 'feed',
          items: [item('新型が、出た！', 'https://y/1'), item('別の話', 'https://y/2')],
        },
      ],
      { urls: new Set(['https://x/4']), titles: new Set() },
      NOW,
    )
    assert.deepEqual(
      candidates.map((c) => [c.n, c.title, c.from, c.trial]),
      [
        [1, '新型が出た', 'a', false],
        [2, '別の話', 'b', true],
      ],
    )
  })

  it('検索一つから入れる数に上限がある', () => {
    const items = Array.from({ length: 10 }, (_, i) => item(`話${i}`, `https://x/${i}`))
    const candidates = buildCandidates(
      [{ from: 'a', fromName: 'a', trial: false, kind: 'query', items }],
      { urls: new Set(), titles: new Set() },
      NOW,
    )
    assert.equal(candidates.length, 6)
  })
})

describe('parsePick', () => {
  const candidates = buildCandidates(
    [{ from: 'a', fromName: '自転車', trial: false, kind: 'query', items: [item('一', 'https://x/1'), item('二', 'https://x/2')] }],
    { urls: new Set(), titles: new Set() },
    NOW,
  )

  it('URL と見出しは候補から引き直し、知らない番号と重なりは落とす', () => {
    const cards = parsePick(
      `はい\n${JSON.stringify({
        cards: [
          { n: 2, group: '自転車', reason: 'この前話していた', url: 'https://evil/' },
          { n: 9, reason: '無い番号' },
          { n: 2, reason: '重なり' },
          { n: '1', reason: '文字の番号' },
        ],
      })}`,
      candidates,
    )
    assert.deepEqual(
      cards.map((card) => [card.title, card.url, card.reason]),
      [
        ['二', 'https://x/2', 'この前話していた'],
        ['一', 'https://x/1', '文字の番号'],
      ],
    )
  })

  it('読めなければ空', () => {
    assert.deepEqual(parsePick('ごめんなさい', candidates), [])
  })
})

const BOOK: NewsInterests = {
  interests: [
    { id: 'i1', name: '自転車', queries: ['電動アシスト自転車'], weight: 0.6, trial: false, origin: '', addedAt: '' },
    { id: 'i2', name: '園芸', queries: ['園芸'], weight: 0.2, trial: true, origin: '', addedAt: '' },
  ],
  feeds: [],
  evolvedOn: null,
}

describe('applyChanges / revertRevision', () => {
  it('足す・直す・消すを当て、一件ずつ戻せる', () => {
    const { book, revisions } = applyChanges(
      JSON.stringify({
        changes: [
          { type: 'update', id: 'i1', weight: 0.8, reason: 'よく開いた' },
          { type: 'remove', id: 'i2', reason: '開かなかった' },
          { type: 'add', name: '登山', queries: ['登山 装備'], weight: 0.3, reason: '会話に出た' },
          { type: 'update', id: 'nope', weight: 1 },
          { type: 'update', id: 'i1', weight: 0.8, reason: '変わらない' },
        ],
      }),
      BOOK,
      NOW,
    )
    assert.deepEqual(
      book.interests.map((i) => [i.name, i.weight, i.trial]),
      [
        ['自転車', 0.8, false],
        ['登山', 0.3, true],
      ],
    )
    assert.deepEqual(revisions.map((r) => r.kind), ['update', 'remove', 'add'])

    const undoRemove = revertRevision(book, revisions[1]!)
    assert.ok(undoRemove.interests.some((i) => i.id === 'i2'))
    const undoAdd = revertRevision(book, revisions[2]!)
    assert.ok(!undoAdd.interests.some((i) => i.name === '登山'))
    const undoUpdate = revertRevision(book, revisions[0]!)
    assert.equal(undoUpdate.interests.find((i) => i.id === 'i1')?.weight, 0.6)
  })
})

describe('interestStats / seenOf', () => {
  const card = (from: string, extra: object = {}) => ({
    id: from,
    title: `見出し${from}`,
    url: `https://x/${from}`,
    source: '',
    publishedAt: null,
    excerpt: null,
    reason: '',
    group: '',
    from,
    explore: false,
    ...extra,
  })
  const shelves: NewsShelf[] = [
    { date: '2026-11-28', builtAt: '', viewedAt: 'x', cards: [card('i1', { reaction: 'more', openedAt: 'x' }), card('i2')] },
    { date: '2026-11-27', builtAt: '', cards: [card('i1', { reaction: 'less' })] },
  ]

  it('棚を開いた日の分だけ数える', () => {
    const stats = interestStats(shelves)
    assert.deepEqual(stats.get('i1'), { shown: 1, opened: 1, more: 1, less: 0, talked: 0 })
    assert.deepEqual(stats.get('i2'), { shown: 1, opened: 0, more: 0, less: 0, talked: 0 })
  })

  it('開いていない日の分も、出したものとしては覚える', () => {
    const seen = seenOf(shelves)
    assert.equal(seen.urls.size, 2)
    assert.ok(seen.titles.has(titleKey('見出しi1')))
  })
})
