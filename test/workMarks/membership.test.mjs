import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import {
  addMark,
  createDefaultMarks,
  markMembershipChange,
  moveMark,
  packIds,
  READ_MARK,
  setMark,
  setMarkGroup,
  setMarkProgress,
} from '../../src/common/workMarks.ts'

const PROGRESS_MARK = 'continue'

/** A whole `workMarks` value over `marks`. */
function table(marks, rest = {}) {
  return { enabled: true, marks, version: 1, ...rest }
}

/** A default table with `read` carrying works 1 and 2. */
function start() {
  const marks = createDefaultMarks()
  marks.read.items = packIds(['1', '2'])
  return marks
}

describe('which works a change to the mark table touches', () => {
  test('setting a mark names the work', () => {
    const before = start()
    assert.deepEqual(markMembershipChange(table(before), table(setMark(before, '7', 'good', true))), ['7'])
  })

  test('clearing a mark names the work', () => {
    const before = start()
    assert.deepEqual(markMembershipChange(table(before), table(setMark(before, '2', READ_MARK, false))), ['2'])
  })

  test('a mark that clears the others in its group names the work once', () => {
    const before = start()
    const after = setMark(before, '1', 'good', true)
    assert.notEqual(after.read.items, before.read.items, 'read was cleared off work 1')
    assert.deepEqual(markMembershipChange(table(before), table(after)), ['1'])
  })

  test('a group-level change names the work', () => {
    const before = start()
    assert.deepEqual(markMembershipChange(table(before), table(setMarkGroup(before, '9', READ_MARK, true))), ['9'])
  })

  test('progress alone names the work', () => {
    const before = setMarkProgress(start(), '5', PROGRESS_MARK, { chapter: 2 })
    const after = setMarkProgress(before, '5', PROGRESS_MARK, { chapter: 3 })
    assert.deepEqual(markMembershipChange(table(before), table(after)), ['5'])
  })

  test('a wait set on a work\'s progress names the work', () => {
    const before = setMarkProgress(start(), '5', PROGRESS_MARK, { chapter: 2 })
    const after = setMarkProgress(before, '5', PROGRESS_MARK, { chapter: 2, waitUntil: 20000 })
    assert.deepEqual(markMembershipChange(table(before), table(after)), ['5'])
  })

  test('several works at once are each named, in order', () => {
    const before = start()
    const after = setMark(setMark(before, '30', 'good', true), '4', 'bad', true)
    assert.deepEqual(markMembershipChange(table(before), table(after)), ['30', '4'].sort())
  })

  test('the same table names no work', () => {
    const marks = start()
    assert.deepEqual(markMembershipChange(table(marks), table(structuredClone(marks))), [])
  })

  test('a progress entry for a work without the mark counts for nothing', () => {
    const before = start()
    const after = structuredClone(before)
    after[PROGRESS_MARK].progress = '8:2'
    assert.deepEqual(markMembershipChange(table(before), table(after)), [])
  })
})

describe('a change to the table itself is not a membership change', () => {
  const cases = [
    ['a label', (m) => { m.good.label = 'Great' }],
    ['a colour', (m) => { m.good.color = '#000' }],
    ['a description', (m) => { m.good.description = 'liked it' }],
    ['whether a mark hides', (m) => { m.read.hideSearchResult = true }],
    ['a mark switched off', (m) => { m.good.disabled = true }],
    ['a mark moved to another group', (m) => { delete m.good.triggerAlias }],
  ]
  for (const [what, edit] of cases) {
    test(what, () => {
      const before = start()
      const after = structuredClone(before)
      edit(after)
      assert.equal(markMembershipChange(table(before), table(after)), null)
    })
  }

  test('a mark added', () => {
    const before = start()
    assert.equal(markMembershipChange(table(before), table(addMark(before, 'Reread'))), null)
  })

  test('the order', () => {
    const before = start()
    const after = moveMark(before, 'good', -1)
    assert.notDeepEqual(after, before)
    assert.equal(markMembershipChange(table(before), table(after)), null)
  })

  test('the feature switch', () => {
    const marks = start()
    assert.equal(markMembershipChange(table(marks), table(marks, { enabled: false })), null)
  })

  test('the hide mode', () => {
    const marks = start()
    assert.equal(markMembershipChange(table(marks), table(marks, { hideMode: 'hide' })), null)
  })

  test('the hide priority', () => {
    const marks = start()
    assert.equal(markMembershipChange(table(marks), table(marks, { hidePriority: 3 })), null)
  })

  test('a table edit and a mark in one change', () => {
    const before = start()
    const after = setMark(before, '7', 'good', true)
    after.good = { ...after.good, label: 'Great' }
    assert.equal(markMembershipChange(table(before), table(after)), null)
  })
})
