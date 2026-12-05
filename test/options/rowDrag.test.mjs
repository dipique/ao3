import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import { arrangeRows, edgeScroll, ROW_DRAG_EDGE, ROW_DRAG_MAX_SPEED } from '../../src/options_ui/model/rowDrag.ts'

describe('arrangeRows', () => {
  const ROWS = [{ at: 0 }, { at: 1 }, { at: 2 }]
  const key = row => String(row.at)

  test('with no drag under way, is the rows as they are', () => {
    assert.equal(arrangeRows(ROWS, key, null), ROWS)
  })

  test('puts the rows in the order the drag shows', () => {
    assert.deepEqual(arrangeRows(ROWS, key, ['1', '2', '0']), [{ at: 1 }, { at: 2 }, { at: 0 }])
  })

  test('a row the order leaves out goes last, and a key with no row is skipped', () => {
    assert.deepEqual(arrangeRows(ROWS, key, ['2', '9', '0']), [{ at: 2 }, { at: 0 }, { at: 1 }])
  })
})

describe('edgeScroll', () => {
  const TOP = 100
  const BOTTOM = 400

  test('is still away from the edges', () => {
    assert.equal(edgeScroll(250, TOP, BOTTOM), 0)
    assert.equal(edgeScroll(TOP + ROW_DRAG_EDGE, TOP, BOTTOM), 0)
    assert.equal(edgeScroll(BOTTOM - ROW_DRAG_EDGE, TOP, BOTTOM), 0)
  })

  test('scrolls up near the top and down near the bottom, faster the closer the pointer', () => {
    const near = edgeScroll(TOP + ROW_DRAG_EDGE / 2, TOP, BOTTOM)
    const nearer = edgeScroll(TOP + ROW_DRAG_EDGE / 4, TOP, BOTTOM)
    assert.ok(near < 0)
    assert.ok(nearer < near)
    assert.equal(edgeScroll(BOTTOM - ROW_DRAG_EDGE / 2, TOP, BOTTOM), -near)
  })

  test('is at its fastest on an edge and past it', () => {
    assert.equal(edgeScroll(TOP, TOP, BOTTOM), -ROW_DRAG_MAX_SPEED)
    assert.equal(edgeScroll(TOP - 300, TOP, BOTTOM), -ROW_DRAG_MAX_SPEED)
    assert.equal(edgeScroll(BOTTOM + 300, TOP, BOTTOM), ROW_DRAG_MAX_SPEED)
  })

  test('a view too short for two edge zones splits it at its middle', () => {
    assert.ok(edgeScroll(110, 100, 130) < 0)
    assert.ok(edgeScroll(120, 100, 130) > 0)
  })
})
