import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import { savedIndexAnswers, savedIndexChanges } from '../../src/common/markedForLater.ts'

const changes = (before, after) => [...savedIndexChanges(new Set(before), new Set(after))]

describe('savedIndexChanges', () => {
  test('a work that came onto the index is saved', () => {
    assert.deepEqual(changes(['1'], ['1', '2']), [['2', true]])
  })

  test('a work that went off it is not', () => {
    assert.deepEqual(changes(['1', '2'], ['2']), [['1', false]])
  })

  test('both at once', () => {
    assert.deepEqual(new Map(changes(['1', '2'], ['2', '3'])), new Map([['1', false], ['3', true]]))
  })

  test('the same set, in any order, is no change', () => {
    assert.deepEqual(changes(['1', '2'], ['2', '1']), [])
    assert.deepEqual(changes([], []), [])
  })
})

describe('savedIndexAnswers', () => {
  const NOW = 1_800_000_000_000
  const DAY = 24 * 60 * 60_000

  test('an index caught up within the interval answers for every work, on it or not', () => {
    assert.equal(savedIndexAnswers(NOW - DAY + 1, DAY, NOW), true)
  })

  test('one caught up the interval ago or longer only suggests', () => {
    assert.equal(savedIndexAnswers(NOW - DAY, DAY, NOW), false)
  })

  test('nor does one never caught up, one stamped ahead of now, or any with no interval', () => {
    assert.equal(savedIndexAnswers(undefined, DAY, NOW), false)
    assert.equal(savedIndexAnswers(0, DAY, NOW), false)
    assert.equal(savedIndexAnswers(NOW + 1, DAY, NOW), false)
    assert.equal(savedIndexAnswers(NOW, 0, NOW), false)
  })
})
