import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import { isCopyBegunOver } from '../../src/content_script/searchView/readDate.ts'

describe('a refresh that began over a stored copy', () => {
  test('finds the stored copy to be the one it began over by its date', () => {
    assert.equal(isCopyBegunOver(5_000, { scrapedAt: 5_000 }), true)
  })

  test('finds a copy written since to be another', () => {
    assert.equal(isCopyBegunOver(5_000, { scrapedAt: 5_001 }), false)
    assert.equal(isCopyBegunOver(5_000, { scrapedAt: 4_999 }), false)
  })

  test('finds a copy removed since to be gone', () => {
    assert.equal(isCopyBegunOver(5_000, null), false)
    assert.equal(isCopyBegunOver(5_000, undefined), false)
  })

  test('begun with no copy stored, reads over none, and not over one written since', () => {
    assert.equal(isCopyBegunOver(undefined, null), true)
    assert.equal(isCopyBegunOver(undefined, { scrapedAt: 5_000 }), false)
  })
})
