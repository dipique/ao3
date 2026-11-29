import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import { dayOf } from '../../src/common/trackedLists.ts'
import { allBefore, catchUpDay, caughtUpAtAfter, caughtUpTime, mergeCaughtUp, reachesBefore } from '../../src/content_script/searchView/catchUp.ts'

/** 29 Nov 2026, 01:00 UTC. */
const AT = Date.UTC(2026, 10, 29, 1)

/** A work last visited on `visited` ("27 Nov 2026"), or on no day the list knows. */
const work = (workId, visited = null, from = 'stored') => ({ workId, visited, from })
const visitedDay = w => (w.visited ? dayOf(w.visited) : null)
const ids = works => works.map(w => w.workId)

describe('caughtUpTime', () => {
  test('is the copy\'s own stamp', () => {
    assert.equal(caughtUpTime({ scrapedAt: AT, caughtUpAt: AT - 5 }), AT - 5)
  })

  test('is when it was read, for a copy stored before the stamp was kept', () => {
    assert.equal(caughtUpTime({ scrapedAt: AT }), AT)
  })

  test('is 0 for a copy that never caught up', () => {
    assert.equal(caughtUpTime({ scrapedAt: AT, caughtUpAt: 0 }), 0)
  })
})

describe('catchUpDay', () => {
  test('is the day before the copy last caught up', () => {
    assert.equal(catchUpDay({ scrapedAt: AT }), dayOf('28 Nov 2026'))
  })

  test('is null for a copy that never caught up', () => {
    assert.equal(catchUpDay({ scrapedAt: AT, caughtUpAt: 0 }), null)
  })
})

describe('caughtUpAtAfter', () => {
  test('a write that caught up is stamped with its read', () => {
    assert.equal(caughtUpAtAfter({ caughtUpAt: 5 }, true, AT), AT)
    assert.equal(caughtUpAtAfter(undefined, true, AT), AT)
  })

  test('a write that didn\'t keeps the stamp it was written over', () => {
    assert.equal(caughtUpAtAfter({ caughtUpAt: 5 }, false, AT), 5)
  })

  test('and over a copy stored before the stamp was kept, still has none', () => {
    assert.equal(caughtUpAtAfter({}, false, AT), undefined)
  })

  test('a first copy that didn\'t catch up never has', () => {
    assert.equal(caughtUpAtAfter(undefined, false, AT), 0)
  })
})

describe('reachesBefore', () => {
  const day = dayOf('28 Nov 2026')

  test('a page holding a work visited before the day reaches back', () => {
    assert.equal(reachesBefore([work('1', '29 Nov 2026'), work('2', '27 Nov 2026')], day, visitedDay), true)
  })

  test('a page of works visited on the day or since does not', () => {
    assert.equal(reachesBefore([work('1', '29 Nov 2026'), work('2', '28 Nov 2026')], day, visitedDay), false)
  })

  test('nor does a work on no known day', () => {
    assert.equal(reachesBefore([work('1')], day, visitedDay), false)
  })
})

describe('mergeCaughtUp', () => {
  const day = dayOf('28 Nov 2026')

  test('the pages read, then the stored works visited before the day', () => {
    const fresh = [work('3', '29 Nov 2026', 'fresh'), work('1', '29 Nov 2026', 'fresh')]
    const stored = [work('1', '27 Nov 2026'), work('2', '20 Nov 2026'), work('4', '10 Nov 2026')]
    const merged = mergeCaughtUp(fresh, stored, day, visitedDay)
    assert.deepEqual(ids(merged), ['3', '1', '2', '4'])
    assert.equal(merged[1].from, 'fresh')
  })

  test('a stored work visited on the day or since that the pages lack has left the list', () => {
    const fresh = [work('3', '29 Nov 2026', 'fresh')]
    const stored = [work('5', '28 Nov 2026'), work('6', '29 Nov 2026'), work('2', '20 Nov 2026')]
    assert.deepEqual(ids(mergeCaughtUp(fresh, stored, day, visitedDay)), ['3', '2'])
  })

  test('a stored work on no known day is kept', () => {
    assert.deepEqual(ids(mergeCaughtUp([work('3', '29 Nov 2026', 'fresh')], [work('7')], day, visitedDay)), ['3', '7'])
  })
})

describe('allBefore', () => {
  const day = dayOf('28 Nov 2026')

  test('a page whose every work is dated before the day', () => {
    assert.equal(allBefore([work('1', '27 Nov 2026'), work('2', '20 Nov 2026')], day, visitedDay), true)
  })

  test('not one with a single work dated on the day or since, wherever it is', () => {
    assert.equal(allBefore([work('1', '20 Nov 2026'), work('2', '28 Nov 2026')], day, visitedDay), false)
  })

  test('nor one holding a work on no known day, nor an empty page', () => {
    assert.equal(allBefore([work('1', '20 Nov 2026'), work('2')], day, visitedDay), false)
    assert.equal(allBefore([], day, visitedDay), false)
  })
})

describe('catchUpDay of a tracked copy', () => {
  test('is the last day it is settled through by date, however recently it was written', () => {
    assert.equal(catchUpDay({ scrapedAt: AT, settledThrough: dayOf('20 Nov 2026') }), dayOf('20 Nov 2026'))
  })
})
