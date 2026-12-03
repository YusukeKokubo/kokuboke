import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

process.env.TZ = 'Asia/Tokyo'

const { dayOf, weekdayOf } = await import('./day')

describe('dayOf', () => {
  it('4 時より前は前の日に入る', () => {
    assert.equal(dayOf(new Date('2026-10-12T01:05:00+09:00')), '2026-10-11')
    assert.equal(dayOf(new Date('2026-10-12T03:59:00+09:00')), '2026-10-11')
    assert.equal(dayOf(new Date('2026-10-12T04:00:00+09:00')), '2026-10-12')
  })
})

describe('weekdayOf', () => {
  it('2026-10-11 は日曜', () => {
    assert.equal(weekdayOf('2026-10-11'), 0)
  })
})
