import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { after, describe, it } from 'node:test'
import type { NewsCard } from '../../shared/types'

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kokuboke-news-'))
process.env.DATA_DIR = dataDir
process.env.USERS = 'taro'

const { readShelf, updateCard, updateShelf, writeShelf } = await import('./news')
const { assertUser } = await import('./paths')

after(() => fs.rmSync(dataDir, { recursive: true, force: true }))

const taro = assertUser('taro')

function card(id: string): NewsCard {
  return {
    id,
    title: `見出し${id}`,
    url: `https://example.com/${id}`,
    source: '',
    publishedAt: null,
    excerpt: null,
    group: '',
    from: '',
    explore: false,
  }
}

describe('棚の書き込み', () => {
  it('同じ棚へ同時に書いても、どれも消えない', async () => {
    const date = '2026-11-29'
    await writeShelf(taro, { date, builtAt: '', cards: ['a', 'b', 'c', 'd'].map(card) })

    await Promise.all([
      updateCard(taro, date, 'a', (item) => {
        item.reaction = 'more'
      }),
      updateCard(taro, date, 'b', (item) => {
        item.reaction = 'less'
      }),
      updateCard(taro, date, 'c', (item) => {
        item.openedAt = 'x'
      }),
      updateShelf(taro, date, (shelf) => (shelf ? { ...shelf, viewedAt: 'y' } : null)),
    ])

    const shelf = await readShelf(taro, date)
    assert.equal(shelf?.viewedAt, 'y')
    assert.deepEqual(
      shelf?.cards.map((item) => [item.id, item.reaction ?? null, item.openedAt ?? null]),
      [
        ['a', 'more', null],
        ['b', 'less', null],
        ['c', null, 'x'],
        ['d', null, null],
      ],
    )
  })

  it('無いカードは null を返し、書かない', async () => {
    assert.equal(await updateCard(taro, '2026-11-29', 'nope', () => {}), null)
    assert.equal(await updateCard(taro, '2026-01-01', 'a', () => {}), null)
  })
})
