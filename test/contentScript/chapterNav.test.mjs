import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import { CHAPTER_ARRIVAL_SLACK_PX, chapterJumps, pageJumps } from '../../src/content_script/chapterNav.ts'

const VIEW = { viewportHeight: 800, atBottom: false }

describe('chapterJumps', () => {
  test('above the first chapter: nothing before it, and next is the first chapter', () => {
    assert.deepEqual(chapterJumps([300, 2000, 4000], VIEW), { previous: null, next: 0 })
  })

  test('reading the first chapter: no previous, next is the second', () => {
    assert.deepEqual(chapterJumps([-100, 2000, 4000], VIEW), { previous: null, next: 1 })
  })

  test('a middle chapter: both neighbours', () => {
    assert.deepEqual(chapterJumps([-3000, -500, 1500], VIEW), { previous: 0, next: 2 })
  })

  test('reading the last chapter: no next', () => {
    assert.deepEqual(chapterJumps([-5000, -3000, -10], VIEW), { previous: 1, next: null })
  })

  test('a chapter just jumped to counts as the one being read, despite sub-pixel rounding', () => {
    assert.deepEqual(chapterJumps([-2000, CHAPTER_ARRIVAL_SLACK_PX - 0.5, 3000], VIEW), { previous: 0, next: 2 })
  })

  test('a chapter starting further down than the slack is still ahead', () => {
    assert.deepEqual(chapterJumps([-2000, CHAPTER_ARRIVAL_SLACK_PX + 1, 3000], VIEW), { previous: null, next: 1 })
  })

  test('at the bottom of the page, the last chapter on screen is the one being read, even if it cannot reach the top', () => {
    assert.deepEqual(chapterJumps([-3000, -1000, 400], { viewportHeight: 800, atBottom: true }), { previous: 1, next: null })
  })

  test('at the bottom of the page, a chapter below the viewport is not counted', () => {
    assert.deepEqual(chapterJumps([-3000, -1000, 900], { viewportHeight: 800, atBottom: true }), { previous: 0, next: 2 })
  })

  test('no chapters: nowhere to go', () => {
    assert.deepEqual(chapterJumps([], VIEW), { previous: null, next: null })
  })
})

describe('pageJumps', () => {
  test('at the top of the page: only down to the bottom', () => {
    assert.deepEqual(pageJumps({ scrollY: 0, atBottom: false }), { top: false, bottom: true })
  })

  test('partway down: both ways', () => {
    assert.deepEqual(pageJumps({ scrollY: 1200, atBottom: false }), { top: true, bottom: true })
  })

  test('at the bottom of the page: only up to the top', () => {
    assert.deepEqual(pageJumps({ scrollY: 9000, atBottom: true }), { top: true, bottom: false })
  })
})
