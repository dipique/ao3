import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import { TAG_SET_ACTIONS } from '../../src/common/tagSets.ts'
import {
  findSet,
  moveSet,
  SET_ORDER_OFF,
  setOrderOff,
  setRow,
  shownSets,
  withoutSet,
} from '../../src/options_ui/model/tagSets.ts'

const consolidate = (prime, synonyms) => ({ action: 'consolidate', inputs: synonyms, outputs: [{ name: prime }] })
const BLOOD = consolidate('Blood', ['Gore'])
const FLUFF = consolidate('Fluff', ['Fluffy'])
const DRARRY = { action: 'deconstruct', inputs: ['Harry/Draco'], outputs: [{ name: 'Harry Potter', type: 'C' }, { name: 'Draco Malfoy' }] }

describe('findSet', () => {
  test('finds the set itself, or failing that the first set with the same contents', () => {
    const copy = structuredClone(BLOOD)
    const sets = [FLUFF, BLOOD, copy]
    assert.equal(findSet(sets, copy), 2)
    assert.equal(findSet([FLUFF, copy], BLOOD), 1)
  })

  test('two sets sharing a prime are told apart by the rest of what they hold', () => {
    const other = consolidate('Blood', ['Guts'])
    assert.equal(findSet([structuredClone(BLOOD), structuredClone(other)], other), 1)
  })

  test('a set no longer in the list is not found', () => {
    assert.equal(findSet([FLUFF], BLOOD), null)
  })
})

describe('the list of sets', () => {
  test('a row names the action, then the inputs and the outputs', () => {
    assert.deepEqual(setRow(consolidate('Blood', ['Gore', 'Blood & Violence'])), { action: TAG_SET_ACTIONS.consolidate.label, inputs: 'Gore, Blood & Violence', outputs: 'Blood' })
    assert.deepEqual(setRow(DRARRY), { action: TAG_SET_ACTIONS.deconstruct.label, inputs: 'Harry/Draco', outputs: 'Harry Potter, Draco Malfoy' })
  })

  test('a set with an action this build doesn\'t know is named by it', () => {
    assert.equal(setRow({ action: 'future', inputs: ['A'], outputs: [{ name: 'B' }] }).action, 'future')
  })

  test('deleting a set leaves the others in order', () => {
    assert.deepEqual(withoutSet([BLOOD, FLUFF], 0), [FLUFF])
  })
})

describe('rearranging and searching the sets', () => {
  const SETS = [BLOOD, FLUFF, DRARRY]

  test('moving a set one place swaps it with its neighbour', () => {
    assert.deepEqual(moveSet(SETS, 2, -1), [BLOOD, DRARRY, FLUFF])
    assert.deepEqual(moveSet(SETS, 0, 1), [FLUFF, BLOOD, DRARRY])
    assert.deepEqual(SETS, [BLOOD, FLUFF, DRARRY], 'the list given is left as it was')
  })

  test('a move past either end hands back the list itself', () => {
    assert.equal(moveSet(SETS, 0, -1), SETS)
    assert.equal(moveSet(SETS, 2, 1), SETS)
    assert.equal(moveSet(SETS, 5, -1), SETS)
  })

  test('a search keeps the sets whose action, inputs or outputs hold every term, by their places in the list', () => {
    assert.deepEqual(shownSets(SETS, ''), [0, 1, 2])
    assert.deepEqual(shownSets(SETS, 'gore'), [0])
    assert.deepEqual(shownSets(SETS, 'MALFOY'), [2])
    assert.deepEqual(shownSets(SETS, TAG_SET_ACTIONS.deconstruct.label), [2])
    assert.deepEqual(shownSets(SETS, 'fluff blood'), [])
  })

  test('the order buttons are inert while a search is on, and say why', () => {
    assert.equal(setOrderOff(''), null)
    assert.equal(setOrderOff('  '), null)
    assert.equal(setOrderOff('gore'), SET_ORDER_OFF)
  })
})
