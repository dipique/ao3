import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import { lacksChapter } from '../../src/content_script/units/Stats/chapterDates.ts'

describe('lacksChapter', () => {
  test('nothing cached lacks every chapter', () => {
    assert.equal(lacksChapter(undefined, 0), true)
  })

  test('dates for every chapter up to the last one lack none', () => {
    assert.equal(lacksChapter(['1 Jan', '2 Jan', '3 Jan', '4 Jan', '5 Jan'], 4), false)
  })

  test('dates for all but the newest chapter lack it', () => {
    assert.equal(lacksChapter(['1 Jan', '2 Jan', '3 Jan', '4 Jan'], 4), true)
  })
})
