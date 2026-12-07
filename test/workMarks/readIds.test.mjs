import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import { createDefaultMarks, packIds, readWorkIdsCached, setMark } from '../../src/common/workMarks.ts'

function table(marks, enabled = true) {
  return { enabled, marks, version: 1 }
}

describe('readWorkIdsCached', () => {
  const marks = createDefaultMarks()
  marks.read.items = packIds(['1'])
  marks.good.items = packIds(['2'])

  test('the works carrying any mark of the read group', () => {
    assert.deepEqual([...readWorkIdsCached(table(marks))].sort(), ['1', '2'])
  })

  test('the same marks give the same set, worked out once', () => {
    assert.equal(readWorkIdsCached(table(marks)), readWorkIdsCached(table(marks)))
  })

  test('a write, which gives the table new marks, is read afresh', () => {
    const next = setMark(marks, '3', 'read', true)
    assert.deepEqual([...readWorkIdsCached(table(next))].sort(), ['1', '2', '3'])
    assert.deepEqual([...readWorkIdsCached(table(marks))].sort(), ['1', '2'])
  })

  test('with marks off, nothing is read', () => {
    assert.equal(readWorkIdsCached(table(marks, false)).size, 0)
  })
})
