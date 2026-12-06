import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import { nextWorkCacheStep, WORK_CACHE_LABELS, workCacheState } from '../../src/common/workCache.ts'

describe('workCacheState', () => {
  test('nothing stored is uncached', () => {
    assert.equal(workCacheState({ blurb: false, text: false }), 'none')
  })

  test('a stored blurb alone is the blurb', () => {
    assert.equal(workCacheState({ blurb: true, text: false }), 'blurb')
  })

  test('a stored blurb and text is the text', () => {
    assert.equal(workCacheState({ blurb: true, text: true }), 'text')
  })

  test('text kept without its blurb counts as the text, so the next press removes it', () => {
    assert.equal(workCacheState({ blurb: false, text: true }), 'text')
  })
})

describe('nextWorkCacheStep', () => {
  test('an uncached work keeps its blurb first', () => {
    assert.equal(nextWorkCacheStep('none'), 'keepBlurb')
  })

  test('a work with its blurb kept keeps its text next', () => {
    assert.equal(nextWorkCacheStep('blurb'), 'keepText')
  })

  test('a work with its text kept is forgotten', () => {
    assert.equal(nextWorkCacheStep('text'), 'forget')
  })
})

describe('WORK_CACHE_LABELS', () => {
  test('each state says something of its own', () => {
    const labels = Object.values(WORK_CACHE_LABELS)
    assert.equal(labels.length, 3)
    assert.equal(new Set(labels).size, 3)
  })
})
