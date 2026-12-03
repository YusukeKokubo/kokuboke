import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

process.env.TZ = 'Asia/Tokyo'

const { applyGoalPatch, describeStepChanges, isGoalDue, isIdeaStale, mergeSteps, newGoalPlan, nextRunAt, normalizePlan, parseDraft, parseWork } =
  await import('./plan')

function counter(): () => string {
  let i = 0
  return () => `n${++i}`
}

describe('nextRunAt / isGoalDue', () => {
  const plan = {
    ...newGoalPlan(),
    steps: [{ id: 'a', text: 'x', state: 'doing' as const }],
    everyDays: 2 as const,
    hour: 8,
    lastRunAt: '2026-12-03T21:30:00+09:00',
  }

  it('前に進めた日から everyDays 日後の hour 時', () => {
    assert.equal(nextRunAt(plan)?.toISOString(), new Date('2026-12-05T08:00:00+09:00').toISOString())
  })

  it('その時刻より前は進めない', () => {
    assert.equal(isGoalDue(plan, new Date('2026-12-05T07:59:00+09:00')), false)
    assert.equal(isGoalDue(plan, new Date('2026-12-05T08:00:00+09:00')), true)
  })

  it('返事待ち・止めている・計画がまだ無い・手順が残っていないときは進めない', () => {
    const later = new Date('2026-12-10T12:00:00+09:00')
    assert.equal(isGoalDue({ ...plan, steps: [{ id: 'a', text: 'x', state: 'done' }] }, later), false)
    assert.equal(isGoalDue({ ...plan, ask: { text: 'どっち？', choices: [] } }, later), false)
    assert.equal(isGoalDue({ ...plan, paused: true }, later), false)
    assert.equal(isGoalDue({ ...plan, lastRunAt: null }, later), false)
  })
})

describe('mergeSteps', () => {
  const current = [
    { id: 'a', text: '教材を選ぶ', state: 'done' as const },
    { id: 'b', text: '一章を読む', state: 'doing' as const },
  ]

  it('知っている id は残し、知らない id と id の無いものには振り直す', () => {
    const merged = mergeSteps(
      current,
      [
        { id: 'a', text: '教材を選ぶ', state: 'done' },
        { id: 'b', text: '一章を読む', state: 'done' },
        { id: 'zzz', text: '二章を読む', state: 'doing' },
        { text: '模試を受ける' },
      ],
      counter(),
    )
    assert.deepEqual(
      merged.map((step) => [step.id, step.state]),
      [
        ['a', 'done'],
        ['b', 'done'],
        ['n1', 'doing'],
        ['n2', 'todo'],
      ],
    )
  })

  it('同じ id が二度出たら、二つめは別の手順として扱う', () => {
    const merged = mergeSteps(current, [{ id: 'a', text: 'x' }, { id: 'a', text: 'y' }], counter())
    assert.deepEqual(merged.map((step) => step.id), ['a', 'n1'])
  })
})

describe('describeStepChanges', () => {
  it('済み・足した・外したを行にする', () => {
    const before = [
      { id: 'a', text: '教材を選ぶ', state: 'doing' as const },
      { id: 'b', text: '古い手順', state: 'todo' as const },
    ]
    const after = [
      { id: 'a', text: '教材を選ぶ', state: 'done' as const },
      { id: 'c', text: '一章を読む', state: 'todo' as const },
    ]
    assert.deepEqual(describeStepChanges(before, after), ['済み: 教材を選ぶ', '足した: 一章を読む', '外した: 古い手順'])
  })

  it('変わっていなければ空', () => {
    const steps = [{ id: 'a', text: 'x', state: 'todo' as const }]
    assert.deepEqual(describeStepChanges(steps, steps), [])
  })
})

describe('parseDraft', () => {
  it('本文と <plan> の JSON を分ける', () => {
    const draft = parseDraft(
      'こんな計画でどう？\n\n<plan>\n{"name":"AWS の資格","outcome":"3 月に合格","steps":[{"text":"範囲を知る"},{"text":"模試"}],"everyDays":1,"hour":21}\n</plan>',
    )
    assert.equal(draft?.body, 'こんな計画でどう？')
    assert.equal(draft?.name, 'AWS の資格')
    assert.equal(draft?.steps.length, 2)
    assert.equal(draft?.everyDays, 1)
    assert.equal(draft?.hour, 21)
  })

  it('選べない間隔と時刻は既定に寄せる', () => {
    const draft = parseDraft('<plan>{"steps":[{"text":"x"}],"everyDays":5,"hour":23}</plan>')
    assert.equal(draft?.everyDays, 2)
    assert.equal(draft?.hour, 7)
  })

  it('手順が無ければ null', () => {
    assert.equal(parseDraft('<plan>{"steps":[]}</plan>'), null)
    assert.equal(parseDraft('計画だけ書いた'), null)
  })
})

describe('parseWork', () => {
  const current = [{ id: 'a', text: '教材を選ぶ', state: 'doing' as const }]

  it('<plan> が無ければ手順は直さない', () => {
    assert.deepEqual(parseWork('今日の単元はこれ。', current), { body: '今日の単元はこれ。', steps: null, ask: null })
  })

  it('問いと手順の直しを読む', () => {
    const work = parseWork(
      '候補を比べたよ。\n<plan>{"steps":[{"id":"a","text":"教材を選ぶ","state":"done"}],"ask":{"text":"どれにする？","choices":["A","B"]}}</plan>',
      current,
    )
    assert.equal(work?.steps?.[0]?.state, 'done')
    assert.deepEqual(work?.ask, { text: 'どれにする？', choices: ['A', 'B'] })
  })

  it('本文が空なら null', () => {
    assert.equal(parseWork('<plan>{}</plan>', current), null)
  })
})

describe('isIdeaStale', () => {
  const now = new Date('2026-12-31T12:00:00+09:00')

  it('広げてから触られずにひと月たったものだけ', () => {
    const plan = { kind: 'idea' as const, expandedAt: '2026-11-01T10:00:00+09:00', nudgedAt: null }
    assert.equal(isIdeaStale(plan, '2026-11-01T10:00:00+09:00', now), true)
    assert.equal(isIdeaStale(plan, '2026-12-20T10:00:00+09:00', now), false)
    assert.equal(isIdeaStale({ ...plan, expandedAt: null }, '2026-11-01T10:00:00+09:00', now), false)
  })

  it('聞いた後に触られていなければ、もう聞かない', () => {
    const plan = { kind: 'idea' as const, expandedAt: '2026-10-01T10:00:00+09:00', nudgedAt: '2026-11-01T10:00:00+09:00' }
    assert.equal(isIdeaStale(plan, '2026-11-01T10:00:00+09:00', now), false)
  })
})

describe('normalizePlan', () => {
  it('目標でもアイデアでもなければ null', () => {
    assert.equal(normalizePlan({ kind: 'diary' }), null)
    assert.equal(normalizePlan(null), null)
  })
})

describe('applyGoalPatch', () => {
  const now = new Date('2026-12-08T09:00:00+09:00')
  const plan = {
    ...newGoalPlan(),
    steps: [{ id: 'a', text: 'x', state: 'doing' as const }],
    paused: true,
    lastRunAt: '2026-12-01T21:00:00+09:00',
    previousSteps: [],
  }

  it('再開したらその時から数え直す', () => {
    assert.equal(applyGoalPatch(plan, { paused: false }, now).lastRunAt, now.toISOString())
  })

  it('手順を直したら AI の直しを戻す先は消す。同じ id は一つにする', () => {
    const next = applyGoalPatch(plan, { steps: [{ id: 'a', text: 'y' }, { id: 'a', text: 'z' }] }, now)
    assert.deepEqual(next.steps.map((step) => step.text), ['y'])
    assert.equal(next.previousSteps, null)
  })

  it('形の合わない欄は無視する', () => {
    const next = applyGoalPatch(plan, { everyDays: 5, hour: 23, outcome: 3 }, now)
    assert.equal(next.everyDays, plan.everyDays)
    assert.equal(next.hour, plan.hour)
    assert.equal(next.outcome, plan.outcome)
  })
})
