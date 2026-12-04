import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { after, describe, it } from 'node:test'

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kokuboke-watch-'))
process.env.DATA_DIR = dataDir
process.env.USERS = 'taro'

const { clearWatchMemory, readWatchMemory, rememberItems, updateWatchMemory } = await import('./watch')
const { createTopic, renameTopic } = await import('./topic')
const { assertUser } = await import('./paths')

after(() => fs.rmSync(dataDir, { recursive: true, force: true }))

const taro = assertUser('taro')

describe('見張りの覚え', () => {
  it('会話に付いて残り、名前を変えても読める。消すと空に戻る', async () => {
    const topic = await createTopic(taro, { name: '熱海の宿' })
    assert.deepEqual(await readWatchMemory(taro, topic.slug), { textHash: null, items: [], known: {} })

    await updateWatchMemory(taro, topic.slug, (memory) => ({
      ...memory,
      textHash: 'abc',
      known: { a: { title: 'A', price: 1, seenAt: '2026-11-29T00:00:00Z' } },
    }))
    await renameTopic(taro, topic.slug, { name: '熱海' })
    const memory = await readWatchMemory(taro, topic.slug)
    assert.equal(memory.textHash, 'abc')
    assert.equal(Object.keys(memory.known).length, 1)

    await clearWatchMemory(taro, topic.slug)
    assert.equal((await readWatchMemory(taro, topic.slug)).textHash, null)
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
})
