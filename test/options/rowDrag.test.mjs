import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import { dropPlace, dropTarget, edgeScroll, ROW_DRAG_EDGE, ROW_DRAG_MAX_SPEED } from '../../src/options_ui/model/rowDrag.ts'

describe('dropTarget', () => {
  // Three 30 px rows from 100 down, touching, with a 10 px gap before a fourth.
  const ROWS = [
    { key: 'a', top: 100, bottom: 130 },
    { key: 'b', top: 130, bottom: 160 },
    { key: 'c', top: 160, bottom: 190 },
    { key: 'd', top: 200, bottom: 230 },
  ]

  test('is the row under the pointer, before it in its top half and after it in its bottom half', () => {
    assert.deepEqual(dropTarget(ROWS, 'a', 162), { key: 'c', side: 'before' })
    assert.deepEqual(dropTarget(ROWS, 'a', 188), { key: 'c', side: 'after' })
    assert.deepEqual(dropTarget(ROWS, 'a', 145), { key: 'b', side: 'after' })
  })

  test('crossing from one row into the row above goes from the top of the lower to the bottom of the upper', () => {
    assert.deepEqual(dropTarget(ROWS, 'd', 161), { key: 'c', side: 'before' })
    assert.deepEqual(dropTarget(ROWS, 'd', 159), { key: 'b', side: 'after' })
  })

  test('the middle of a row is its bottom half', () => {
    assert.deepEqual(dropTarget(ROWS, 'a', 175), { key: 'c', side: 'after' })
  })

  test('is nothing over the dragged row itself', () => {
    assert.equal(dropTarget(ROWS, 'b', 131), null)
    assert.equal(dropTarget(ROWS, 'b', 159), null)
  })

  test('a gap between rows belongs to the bottom of the row above it', () => {
    assert.deepEqual(dropTarget(ROWS, 'a', 195), { key: 'c', side: 'after' })
  })

  test('above the first row is before it, and below the last is after it', () => {
    assert.deepEqual(dropTarget(ROWS, 'c', 40), { key: 'a', side: 'before' })
    assert.deepEqual(dropTarget(ROWS, 'a', 900), { key: 'd', side: 'after' })
  })

  test('is nothing with no rows', () => {
    assert.equal(dropTarget([], 'a', 100), null)
  })
})

describe('dropPlace', () => {
  test('is the dragged row\'s place once it is moved before or after the target', () => {
    assert.equal(dropPlace(4, 2, 'before'), 2)
    assert.equal(dropPlace(4, 2, 'after'), 3)
    assert.equal(dropPlace(0, 3, 'after'), 3)
    assert.equal(dropPlace(0, 3, 'before'), 2)
  })

  test('a target past rows hidden between it and the dragged row is a move', () => {
    // Rows 2 and 3 are hidden: before 4 is past them, as after 1 is coming up.
    assert.equal(dropPlace(1, 4, 'before'), 3)
    assert.equal(dropPlace(4, 1, 'after'), 2)
  })

  test('is nothing beside the dragged row\'s own place, where the drop would move nothing', () => {
    assert.equal(dropPlace(2, 1, 'after'), null)
    assert.equal(dropPlace(2, 3, 'before'), null)
    assert.equal(dropPlace(2, 2, 'before'), null)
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
