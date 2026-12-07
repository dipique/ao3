import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import { createDefaultMarks, packIds, setMark } from '../../src/common/workMarks.ts'
import { changedKeys, handOutMarks, planRun, sameValue, separateMarks } from '../../src/content_script/runPlan.ts'

describe('sameValue', () => {
  test('compares by content, through arrays and objects', () => {
    assert.equal(sameValue({ a: [1, { b: 2 }] }, { a: [1, { b: 2 }] }), true)
    assert.equal(sameValue({ a: [1, { b: 2 }] }, { a: [1, { b: 3 }] }), false)
    assert.equal(sameValue([1, 2], [2, 1]), false)
    assert.equal(sameValue({ a: 1 }, { a: 1, b: undefined }), false)
    assert.equal(sameValue(null, {}), false)
    assert.equal(sameValue([], {}), false)
    assert.equal(sameValue('x', 'x'), true)
    assert.equal(sameValue(Number.NaN, Number.NaN), true)
  })

  test('key order does not matter', () => {
    assert.equal(sameValue({ a: 1, b: 2 }, { b: 2, a: 1 }), true)
  })
})

describe('changedKeys', () => {
  test('keys whose previous value differs from the one now stored', () => {
    const next = { a: 1, b: [2], c: 'x' }
    assert.deepEqual([...changedKeys({ a: 0, b: [2] }, next)], ['a'])
  })

  test('a value written and written back changes nothing', () => {
    assert.deepEqual([...changedKeys({ b: [2] }, { a: 1, b: [2] })], [])
  })

  test('only keys in the batch are weighed', () => {
    assert.deepEqual([...changedKeys({}, { a: 1 })], [])
  })
})

function unit(name, reads, { follows = [], patchesMarks = false } = {}) {
  return { name, reads, follows, patchesMarks }
}

describe('planRun', () => {
  const registry = [
    unit('Copier', []),
    unit('Sets', ['tagSets']),
    unit('Hide', ['rules', 'workMarks'], { follows: ['Copier'] }),
    unit('Toolbar', ['filterToolbar'], { follows: ['Hide'] }),
    unit('Style', ['styleTweaks']),
  ]

  test('the units that read a changed key, in registry order', () => {
    const plan = planRun(new Set(['styleTweaks', 'tagSets']), registry, null)
    assert.deepEqual(plan, { units: ['Sets', 'Style'], marks: null })
  })

  test('nothing changed, nothing re-runs', () => {
    assert.deepEqual(planRun(new Set(), registry, null), { units: [], marks: null })
  })

  test('a unit re-runs with every unit it follows, and with what follows those in turn', () => {
    const plan = planRun(new Set(['rules']), registry, null)
    assert.deepEqual(plan.units, ['Hide', 'Toolbar'])
    const fromCopier = planRun(new Set(['copy']), registry.map(u => u.name === 'Copier' ? { ...u, reads: ['copy'] } : u), null)
    assert.deepEqual(fromCopier.units, ['Copier', 'Hide', 'Toolbar'])
  })

  test('the key that switches a unit on or off is one it reads, so the change re-runs it', () => {
    const plan = planRun(new Set(['filterToolbar']), registry, null)
    assert.deepEqual(plan.units, ['Toolbar'])
  })

  test('the first run, with nothing heard, runs every unit', () => {
    assert.deepEqual(planRun(null, registry, null), { units: registry.map(u => u.name), marks: null })
  })

  test('a mark set or cleared re-runs the units that read the marks and cannot patch them', () => {
    const units = [...registry, unit('Patcher', ['workMarks'], { patchesMarks: true })]
    const plan = planRun(new Set(), units, ['1', '2'])
    assert.deepEqual(plan, { units: ['Hide', 'Toolbar'], marks: ['1', '2'] })
  })

  test('with every reader of the marks able to patch them, a mark re-runs nothing', () => {
    const units = registry.map(u => u.name === 'Hide' ? { ...u, patchesMarks: true } : u)
    assert.deepEqual(planRun(new Set(), units, ['1']), { units: [], marks: ['1'] })
  })
})

describe('separateMarks', () => {
  const table = marks => ({ enabled: true, marks, version: 1 })
  const before = createDefaultMarks()
  before.read.items = packIds(['1'])

  test('a mark set or cleared leaves the table out of the changed keys and names the works', () => {
    const next = { workMarks: table(setMark(before, '7', 'good', true)), rules: [] }
    const result = separateMarks(new Set(['workMarks', 'rules']), { workMarks: table(before) }, next)
    assert.deepEqual([...result.changed], ['rules'])
    assert.deepEqual(result.marks, ['7'])
  })

  test('an edit to the table itself is an ordinary change', () => {
    const edited = { ...before, read: { ...before.read, label: 'Finished' } }
    const result = separateMarks(new Set(['workMarks']), { workMarks: table(before) }, { workMarks: table(edited) })
    assert.deepEqual([...result.changed], ['workMarks'])
    assert.equal(result.marks, null)
  })

  test('a table with no value before is an ordinary change', () => {
    const result = separateMarks(new Set(['workMarks']), {}, { workMarks: table(before) })
    assert.deepEqual([...result.changed], ['workMarks'])
    assert.equal(result.marks, null)
  })

  test('with the table unchanged, nothing is taken out', () => {
    const changed = new Set(['rules'])
    const result = separateMarks(changed, { rules: [] }, { workMarks: table(before), rules: [1] })
    assert.deepEqual([...result.changed], ['rules'])
    assert.equal(result.marks, null)
  })
})

describe('handOutMarks', () => {
  const works = new Set(['7'])
  const unit = (heard, name, hook = w => heard.push([name, [...w]])) => [name, { marksChanged: hook }]

  test('tells each unit the run did not re-run, and none it did', () => {
    const heard = []
    handOutMarks(works, [unit(heard, 'A'), unit(heard, 'B'), ['C', {}]], ['B'], () => assert.fail('nothing fails'))
    assert.deepEqual(heard, [['A', ['7']]])
  })

  test('a unit whose hook throws is reported, and the units after it still hear', () => {
    const heard = []
    const failed = []
    const boom = new Error('boom')
    const throws = () => {
      throw boom
    }
    handOutMarks(works, [unit(heard, 'A', throws), unit(heard, 'B')], [], (name, error) => failed.push([name, error]))
    assert.deepEqual(failed, [['A', boom]])
    assert.deepEqual(heard, [['B', ['7']]])
  })
})
