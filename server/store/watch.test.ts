import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { after, describe, it } from 'node:test'

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kokuboke-watch-'))
process.env.DATA_DIR = dataDir
process.env.USERS = 'taro'

const { addWatch, readHits, appendHit, readWatchState, rememberItems, updateWatch, updateWatchState, assertWatchInput, MAX_WATCHES } =
  await import('./watch')
const { assertUser } = await import('./paths')

after(() => fs.rmSync(dataDir, { recursive: true, force: true }))

const taro = assertUser('taro')
const input = { name: '熱海', url: 'https://www.jalan.net/a', condition: '安い宿', everyHours: 12, enabled: true }

describe('見張りの保存', () => {
  it('画面から来た値を検める', () => {
    assert.deepEqual(assertWatchInput(input), input)
    assert.throws(() => assertWatchInput({ ...input, url: 'file:///etc/passwd' }))
    assert.throws(() => assertWatchInput({ ...input, everyHours: 1 }))
    assert.throws(() => assertWatchInput({ ...input, condition: ' ' }))
  })

  it('URL を変えたら覚えを消す。ほかを直しただけなら残す', async () => {
    const watch = await addWatch(taro, input)
    await updateWatchState(taro, watch.id, (state) => ({ ...state, checkedAt: 'x', known: { a: { title: '', price: 1, detail: '', seenAt: 'x' } } }))

    await updateWatch(taro, watch.id, { ...input, condition: '2食付き' })
    assert.equal(Object.keys((await readWatchState(taro, watch.id)).known).length, 1)

    await updateWatch(taro, watch.id, { ...input, url: 'https://www.jalan.net/b' })
    assert.equal((await readWatchState(taro, watch.id)).checkedAt, null)
  })

  it('数の上限を超えて足せない。同時に足しても数え違えない', async () => {
    await Promise.allSettled(Array.from({ length: MAX_WATCHES + 3 }, () => addWatch(taro, input)))
    const raw = JSON.parse(fs.readFileSync(path.join(dataDir, 'taro', 'watch', 'watches.json'), 'utf8')) as { watches: unknown[] }
    assert.equal(raw.watches.length, MAX_WATCHES)
  })

  it('長く見ていないものは忘れる', () => {
    const now = new Date('2026-11-29T00:00:00Z')
    const out = rememberItems(
      {
        old: { title: '', price: 1, detail: '', seenAt: '2026-10-01T00:00:00Z' },
        recent: { title: '', price: 1, detail: '', seenAt: '2026-11-20T00:00:00Z' },
      },
      [{ key: 'new', title: 'n', url: null, price: 5, priceLabel: '', detail: '', image: null }],
      now,
    )
    assert.deepEqual(Object.keys(out).sort(), ['new', 'recent'])
    assert.equal(out.new!.seenAt, now.toISOString())
  })

  it('知らせた記録は新しい順に返す', async () => {
    for (const id of ['h1', 'h2']) {
      await appendHit(taro, { id, watchId: 'w', watchName: 'w', at: '', headline: id, items: [] })
    }
    assert.deepEqual(
      (await readHits(taro)).map((hit) => hit.id),
      ['h2', 'h1'],
    )
  })
})
