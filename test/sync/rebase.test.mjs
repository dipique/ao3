import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import { rebaseDeep, rebaseEntries, rebaseFields, rebaseOrder, rebaseValue } from '../../src/common/rebase.ts'

const entry = (id, value = id) => ({ id, value })
const byId = item => item.id
const rebase = (base, local, remote) => rebaseEntries(base, local, remote, byId)

describe('rebaseValue', () => {
  test('a value changed here is this browser\'s, whatever the other side did', () => {
    assert.equal(rebaseValue(1, 2, 1), 2)
    assert.equal(rebaseValue(1, 2, 3), 2)
    assert.equal(rebaseValue(1, undefined, 3), undefined)
  })

  test('a value untouched here is the incoming one', () => {
    assert.equal(rebaseValue(1, 1, 3), 3)
    assert.equal(rebaseValue(undefined, undefined, 3), 3)
    assert.deepEqual(rebaseValue({ a: 1, b: [1] }, { b: [1], a: 1 }, { a: 2 }), { a: 2 })
  })
})

describe('rebaseFields', () => {
  const base = { a: 1, b: 1, c: 1, list: [1] }

  test('each field follows the side that changed it', () => {
    assert.deepEqual(rebaseFields(base, { ...base, a: 2 }, { ...base, b: 3, list: [1, 2] }), { a: 2, b: 3, c: 1, list: [1, 2] })
  })

  test('a field both changed is this browser\'s', () => {
    assert.deepEqual(rebaseFields(base, { ...base, a: 2 }, { ...base, a: 3 }), { ...base, a: 2 })
  })

  test('a field added on either side is kept, and one removed on either side is gone', () => {
    const { b, ...withoutB } = base
    const { c, ...withoutC } = base
    assert.deepEqual(rebaseFields(base, { ...withoutB, mine: 1 }, { ...withoutC, theirs: 1 }), { a: 1, list: [1], mine: 1, theirs: 1 })
  })

  test('a skipped field is left out', () => {
    assert.deepEqual(rebaseFields(base, { ...base, a: 2 }, base, ['list', 'c']), { a: 2, b: 1 })
  })

  test('against no base, every field here is this browser\'s', () => {
    assert.deepEqual(rebaseFields({}, { a: 2 }, { a: 3, b: 3 }), { a: 2, b: 3 })
  })

  test('a field named as the prototype is a field like any other', () => {
    const named = value => JSON.parse(`{ "__proto__": ${value}, "a": 1 }`)
    const merged = rebaseFields(named(1), named(1), named(2))
    assert.deepEqual(Object.keys(merged).sort(), ['__proto__', 'a'])
    assert.equal(Object.getOwnPropertyDescriptor(merged, '__proto__').value, 2)
  })
})

describe('rebaseDeep', () => {
  const base = { on: true, limits: { low: 1, high: 9 }, list: [1, 2], name: 'a' }

  test('objects merge field by field, however deep', () => {
    const local = { ...base, limits: { low: 2, high: 9 } }
    const remote = { ...base, on: false, limits: { low: 1, high: 7 } }
    assert.deepEqual(rebaseDeep(base, local, remote), { on: false, limits: { low: 2, high: 7 }, list: [1, 2], name: 'a' })
  })

  test('a field both changed is this browser\'s', () => {
    assert.deepEqual(rebaseDeep(base, { ...base, limits: { low: 2, high: 9 } }, { ...base, limits: { low: 3, high: 9 } }).limits, { low: 2, high: 9 })
  })

  test('a list is one value', () => {
    assert.deepEqual(rebaseDeep(base, { ...base, list: [1, 2, 3] }, { ...base, list: [0, 1, 2] }).list, [1, 2, 3])
    assert.deepEqual(rebaseDeep(base, base, { ...base, list: [0, 1, 2] }).list, [0, 1, 2])
  })

  test('a field added or removed on either side, at any depth', () => {
    const local = { on: true, limits: { low: 1, high: 9, step: 2 }, list: [1, 2] }
    const remote = { ...base, limits: { high: 9 }, extra: { a: 1 } }
    assert.deepEqual(rebaseDeep(base, local, remote), { on: true, limits: { high: 9, step: 2 }, list: [1, 2], extra: { a: 1 } })
  })

  test('an object on one side and none on the other is one value', () => {
    assert.deepEqual(rebaseDeep({ a: 1 }, { a: 1 }, { a: { b: 2 } }), { a: { b: 2 } })
    assert.deepEqual(rebaseDeep({ a: { b: 1 } }, { a: 5 }, { a: { b: 2 } }), { a: 5 })
    assert.deepEqual(rebaseDeep({ a: { b: 1 } }, { a: { b: 1 } }, { a: null }), { a: null })
  })

  test('against no base, the fields of both are kept, this browser\'s where both hold one', () => {
    assert.deepEqual(rebaseDeep(undefined, { a: { x: 1, y: 1 } }, { a: { y: 2, z: 2 } }), { a: { x: 1, y: 1, z: 2 } })
  })

  test('what it was given is left as it was', () => {
    const args = [base, { ...base, limits: { low: 2, high: 9 } }, { ...base, on: false }]
    const before = structuredClone(args)
    rebaseDeep(...args)
    assert.deepEqual(args, before)
  })
})

describe('rebaseEntries', () => {
  const base = [entry('a'), entry('b'), entry('c')]

  test('nothing changed on either side is the base', () => {
    assert.deepEqual(rebase(base, base, base), base)
  })

  test('with nothing changed here, the result is the incoming list', () => {
    const remote = [entry('c', 'edited'), entry('x'), entry('a')]
    assert.deepEqual(rebase(base, base, remote), remote)
  })

  test('with nothing changed there, the result is this browser\'s list', () => {
    const local = [entry('x'), entry('c', 'edited'), entry('a')]
    assert.deepEqual(rebase(base, local, base), local)
  })

  test('an entry added in the middle here stays where it was put while the other side only edits', () => {
    const local = [entry('a'), entry('x'), entry('b'), entry('c')]
    const remote = [entry('a'), entry('b', 'edited'), entry('c')]
    assert.deepEqual(rebase(base, local, remote), [entry('a'), entry('x'), entry('b', 'edited'), entry('c')])
  })

  test('an entry added on each side: both survive, incoming order first', () => {
    const local = [...base, entry('mine')]
    const remote = [...base, entry('theirs')]
    assert.deepEqual(rebase(base, local, remote), [...base, entry('theirs'), entry('mine')])
  })

  test('an entry edited on each side, different entries: both edits survive', () => {
    const local = [entry('a', 'mine'), entry('b'), entry('c')]
    const remote = [entry('a'), entry('b'), entry('c', 'theirs')]
    assert.deepEqual(rebase(base, local, remote), [entry('a', 'mine'), entry('b'), entry('c', 'theirs')])
  })

  test('an entry removed here stays removed, though the other side still has it', () => {
    const local = [entry('a'), entry('c')]
    const remote = [...base, entry('theirs')]
    assert.deepEqual(rebase(base, local, remote), [entry('a'), entry('c'), entry('theirs')])
  })

  test('an entry removed there, untouched here, is removed', () => {
    const local = [...base, entry('mine')]
    const remote = [entry('a'), entry('c')]
    assert.deepEqual(rebase(base, local, remote), [entry('a'), entry('c'), entry('mine')])
  })

  test('the same entry edited on both sides keeps this browser\'s edit', () => {
    const local = [entry('a'), entry('b', 'mine'), entry('c'), entry('l')]
    const remote = [entry('a'), entry('b', 'theirs'), entry('c'), entry('r')]
    assert.deepEqual(rebase(base, local, remote), [entry('a'), entry('b', 'mine'), entry('c'), entry('r'), entry('l')])
  })

  test('the same key added on both sides keeps this browser\'s entry, once', () => {
    const local = [...base, entry('x', 'mine')]
    const remote = [...base, entry('x', 'theirs'), entry('r')]
    assert.deepEqual(rebase(base, local, remote), [...base, entry('x', 'mine'), entry('r')])
  })

  test('an entry edited here and removed there is kept, as this browser left it', () => {
    const local = [entry('a'), entry('b', 'mine'), entry('c')]
    const remote = [entry('a'), entry('c'), entry('r')]
    assert.deepEqual(rebase(base, local, remote), [entry('a'), entry('c'), entry('r'), entry('b', 'mine')])
  })

  test('an entry removed here and edited there stays removed', () => {
    const local = [entry('a'), entry('c'), entry('l')]
    const remote = [entry('a'), entry('b', 'theirs'), entry('c'), entry('r')]
    assert.deepEqual(rebase(base, local, remote), [entry('a'), entry('c'), entry('r'), entry('l')])
  })

  test('an entry removed on both sides is removed', () => {
    const local = [entry('a'), entry('c'), entry('l')]
    const remote = [entry('a'), entry('c'), entry('r')]
    assert.deepEqual(rebase(base, local, remote), [entry('a'), entry('c'), entry('r'), entry('l')])
  })

  test('entries rearranged here stay as this browser arranged them, with what the other side added after them', () => {
    const local = [entry('c'), entry('b'), entry('a')]
    assert.deepEqual(rebase(base, local, [...base, entry('r')]), [...local, entry('r')])
    assert.deepEqual(rebase(base, local, [entry('b'), entry('a', 'theirs'), entry('c')]), [entry('c'), entry('b'), entry('a', 'theirs')])
  })

  test('entries rearranged there, with one added here: the incoming order, then the one added', () => {
    const remote = [entry('c'), entry('b'), entry('a')]
    assert.deepEqual(rebase(base, [entry('a'), entry('x'), entry('b'), entry('c')], remote), [...remote, entry('x')])
  })

  test('an entry added in the middle here goes after the incoming entries once the other side adds one', () => {
    const local = [entry('a'), entry('x'), entry('b'), entry('c')]
    assert.deepEqual(rebase(base, local, [...base, entry('r')]), [...base, entry('r'), entry('x')])
  })

  test('a field order that differs is not an edit', () => {
    const local = [{ value: 'a', id: 'a' }, entry('b'), entry('c'), entry('l')]
    const remote = [entry('a', 'theirs'), entry('b'), entry('c'), entry('r')]
    assert.deepEqual(rebase(base, local, remote), [entry('a', 'theirs'), entry('b'), entry('c'), entry('r'), entry('l')])
  })

  describe('entries sharing a key are paired in the order they come', () => {
    const twice = [entry('a'), entry('a', 'again'), entry('b')]

    test('the rest of the list still merges entry by entry', () => {
      assert.deepEqual(rebase(twice, [...twice, entry('l')], [...twice, entry('r')]), [...twice, entry('r'), entry('l')])
    })

    test('one edited on each side: each edit stands', () => {
      const local = [entry('a', 'mine'), entry('a', 'again'), entry('b')]
      const remote = [entry('a'), entry('a', 'theirs'), entry('b')]
      assert.deepEqual(rebase(twice, local, remote), [entry('a', 'mine'), entry('a', 'theirs'), entry('b')])
    })

    test('a second with the key, added on one side, is an entry added', () => {
      assert.deepEqual(rebase(base, [entry('a'), entry('b'), entry('c'), entry('a', 'again')], [...base, entry('r')]), [...base, entry('r'), entry('a', 'again')])
      assert.deepEqual(rebase(base, [...base, entry('l')], [entry('a'), entry('a', 'again'), entry('b'), entry('c')]), [entry('a'), entry('a', 'again'), entry('b'), entry('c'), entry('l')])
    })

    test('one of the two taken out here stays out', () => {
      assert.deepEqual(rebase(twice, [entry('a'), entry('b')], [...twice, entry('r')]), [entry('a'), entry('b'), entry('r')])
    })
  })

  test('the lists given are left as they were', () => {
    const local = [entry('a', 'mine'), entry('l')]
    const remote = [entry('b', 'theirs'), entry('r')]
    const before = structuredClone([base, local, remote])
    rebase(base, local, remote)
    assert.deepEqual([base, local, remote], before)
  })
})

describe('rebaseOrder', () => {
  const base = ['a', 'b', 'c']

  test('an order only one side changed is that side\'s', () => {
    assert.deepEqual(rebaseOrder(base, base, ['c', 'r', 'a', 'b']), ['c', 'r', 'a', 'b'])
    assert.deepEqual(rebaseOrder(base, ['c', 'l', 'a', 'b'], base), ['c', 'l', 'a', 'b'])
  })

  test('keys rearranged here lead, in this browser\'s order', () => {
    assert.deepEqual(rebaseOrder(base, ['b', 'a', 'c'], ['c', 'a', 'b', 'r']), ['b', 'a', 'c', 'r'])
  })

  test('keys only added or removed here follow the incoming order', () => {
    assert.deepEqual(rebaseOrder(base, ['a', 'l', 'c'], ['c', 'b', 'a']), ['c', 'b', 'a', 'l'])
    assert.deepEqual(rebaseOrder(base, ['a', 'l', 'b', 'c'], ['a', 'b', 'c', 'r']), ['a', 'b', 'c', 'r', 'l'])
  })
})
