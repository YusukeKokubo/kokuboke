import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { after, describe, it } from 'node:test'

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kokuboke-watch-'))
process.env.DATA_DIR = dataDir
process.env.USERS = 'taro'

const {
  addWatch,
  appendHit,
  assertWatchInput,
  changeWatch,
  MAX_WATCHES,
  readHits,
  readWatches,
  readWatchState,
  rememberItems,
  updateWatch,
  updateWatchState,
} = await import('./watch')
const { assertUser } = await import('./paths')

after(() => fs.rmSync(dataDir, { recursive: true, force: true }))

const taro = assertUser('taro')
const input = { name: '', request: '12月の熱海で、一人2万円以下の宿が出たら教えて', everyHours: 12, enabled: true }

describe('見張りの保存', () => {
  it('画面から来た値を検める。名前は空でよい', () => {
    assert.deepEqual(assertWatchInput(input), input)
    assert.throws(() => assertWatchInput({ ...input, request: ' ' }))
    assert.throws(() => assertWatchInput({ ...input, everyHours: 1 }))
    assert.throws(() => assertWatchInput({ ...input, name: 'あ'.repeat(41) }))
  })

  it('足したときはページが決まっていない。名前は頼みごとの頭から付ける', async () => {
    const watch = await addWatch(taro, input)
    assert.equal(watch.url, null)
    assert.equal(watch.name, '12月の熱海で、一人2万円以下の宿が出た…')
  })

  it('頼みごとを変えたらページと覚えを外す。名前や間隔だけなら残す', async () => {
    const watch = await addWatch(taro, input)
    await changeWatch(taro, watch.id, (current) => ({ ...current, url: 'https://www.jalan.net/a', urlNote: '一覧' }))
    await updateWatchState(taro, watch.id, (state) => ({ ...state, checkedAt: 'x', known: { a: { title: '', price: 1, seenAt: 'x' } } }))

    const renamed = await updateWatch(taro, watch.id, { ...input, name: '熱海', everyHours: 24 })
    assert.equal(renamed.refind, false)
    assert.equal(renamed.watch.url, 'https://www.jalan.net/a')
    assert.equal(Object.keys((await readWatchState(taro, watch.id)).known).length, 1)

    const changed = await updateWatch(taro, watch.id, { ...input, request: '草津温泉で' })
    assert.equal(changed.refind, true)
    assert.equal(changed.watch.url, null)
    assert.equal((await readWatchState(taro, watch.id)).checkedAt, null)
  })

  it('前の版の形（URL と condition）も読める', async () => {
    const file = path.join(dataDir, 'taro', 'watch', 'watches.json')
    const doc = JSON.parse(fs.readFileSync(file, 'utf8')) as { watches: unknown[] }
    doc.watches.push({ id: 'old', name: '前の', url: 'https://www.jalan.net/b', condition: '安い宿', everyHours: 6, enabled: true })
    fs.writeFileSync(file, JSON.stringify(doc))
    const old = (await readWatches(taro)).find((row) => row.id === 'old')!
    assert.equal(old.request, '安い宿')
    assert.equal(old.url, 'https://www.jalan.net/b')
  })

  it('数の上限を超えて足せない。同時に足しても数え違えない', async () => {
    await Promise.allSettled(Array.from({ length: MAX_WATCHES + 3 }, () => addWatch(taro, input)))
    assert.equal((await readWatches(taro)).length, MAX_WATCHES)
  })

  it('長く見ていないものは忘れる', () => {
    const now = new Date('2026-11-29T00:00:00Z')
    const out = rememberItems(
      {
        old: { title: '', price: 1, seenAt: '2026-10-01T00:00:00Z' },
        recent: { title: '', price: 1, seenAt: '2026-11-20T00:00:00Z' },
      },
      [{ key: 'new', title: 'n', url: null, price: 5, priceLabel: '' }],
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
