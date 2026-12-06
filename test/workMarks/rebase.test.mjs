import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import { canonicalStringify } from '../../src/common/syncCodec.ts'
import {
  addMark,
  createDefaultMarks,
  listedMarkIds,
  localMarkIds,
  markClears,
  markedWorkIds,
  markIds,
  markIsReorderable,
  markItems,
  markProgress,
  marksForWork,
  moveMark,
  normalizeMarkOrder,
  packIds,
  rebaseMarks,
  setMark,
  setMarkProgress,
  unpackProgress,
} from '../../src/common/workMarks.ts'

/** A mark table holding `fill`'s works, each list under its mark. */
function table(fill = {}) {
  const marks = createDefaultMarks()
  for (const [id, ids] of Object.entries(fill))
    marks[id].items = packIds(ids)
  return { enabled: true, marks, version: 1 }
}

const marked = (workMarks, workId, id, on = true) => ({ ...workMarks, marks: setMark(workMarks.marks, String(workId), id, on) })
const paused = (workMarks, workId, entry) => ({ ...workMarks, marks: setMarkProgress(workMarks.marks, String(workId), 'continue', entry) })
const configured = (workMarks, id, fields) => ({ ...workMarks, marks: { ...workMarks.marks, [id]: { ...workMarks.marks[id], ...fields } } })
const carries = (workMarks, workId) => marksForWork(workMarks.marks, String(workId))
const works = (workMarks, id) => [...markItems(workMarks.marks, id)].map(Number)

/**
 * No work carries two marks one of which clears the other, no progress
 * outlives its work's mark, and every mark has a place of its own in the
 * order, those that track progress after the rest.
 */
function assertSound(workMarks) {
  const { marks } = workMarks
  const ids = markIds(marks)
  assert.deepEqual(ids.map(id => marks[id].order), ids.map((_, index) => index), 'each mark has a place of its own')
  assert.deepEqual(localMarkIds(marks), listedMarkIds(marks), 'the marks that track progress come last')
  for (const workId of markedWorkIds(marks)) {
    const on = marksForWork(marks, workId)
    for (const a of on) {
      for (const b of on)
        assert.ok(!markClears(marks, a, b), `work ${workId} carries both ${a} and ${b}`)
    }
  }
  for (const id of localMarkIds(marks)) {
    const members = markItems(marks, id)
    for (const workId of unpackProgress(marks[id].progress ?? '').keys())
      assert.ok(members.has(workId), `progress under ${id} for work ${workId}, which doesn't carry it`)
  }
}

function rebase(base, local, remote) {
  const before = structuredClone([base, local, remote])
  const merged = rebaseMarks(base, local, remote)
  assert.deepEqual([base, local, remote], before, 'the tables given are left as they were')
  assertSound(merged)
  return merged
}

describe('rebaseMarks', () => {
  const base = paused(table({ read: [1, 2], good: [10], favorite: [20] }), 30, { chapter: 3 })

  test('with nothing changed here, the result is the incoming table', () => {
    const remote = configured(paused(marked(marked(base, 4, 'good'), 1, 'read', false), 30, { chapter: 9, waitUntil: 20500 }), 'hot', { label: 'Spicy' })
    assert.deepEqual(rebase(base, base, remote), remote)
  })

  test('with nothing changed there, the result is this browser\'s table', () => {
    const local = { ...configured(paused(marked(marked(base, 4, 'good'), 1, 'read', false), 31, { chapter: 1 }), 'hot', { label: 'Spicy' }), hideMode: 'hide' }
    assert.deepEqual(rebase(base, local, base), local)
  })

  test('works marked on each side all keep their marks', () => {
    const merged = rebase(base, marked(marked(base, 3, 'favorite'), 5, 'read'), marked(marked(base, 4, 'good'), 6, 'read'))
    assert.deepEqual(works(merged, 'read'), [1, 2, 5, 6])
    assert.deepEqual(works(merged, 'favorite'), [3, 20])
    assert.deepEqual(works(merged, 'good'), [4, 10])
  })

  test('a mark taken off here stays off, and one taken off there comes off', () => {
    const merged = rebase(base, marked(marked(base, 1, 'read', false), 7, 'hot'), marked(marked(base, 10, 'good', false), 8, 'hot'))
    assert.deepEqual(works(merged, 'read'), [2])
    assert.deepEqual(works(merged, 'good'), [])
    assert.deepEqual(works(merged, 'hot'), [7, 8])
  })

  test('the same work marked differently on both sides is as this browser marked it', () => {
    const merged = rebase(base, marked(base, 50, 'favorite'), marked(marked(base, 50, 'gross'), 51, 'gross'))
    assert.deepEqual(carries(merged, 50), ['favorite'])
    assert.deepEqual(carries(merged, 51), ['gross'])
  })

  test('a work moved to marks that can\'t sit together ends where this browser moved it', () => {
    const paused1 = rebase(base, paused(base, 1, { chapter: 4 }), marked(base, 1, 'favorite'))
    assert.deepEqual(carries(paused1, 1), ['continue'])
    assert.deepEqual(markProgress(paused1.marks, 'continue').get('1'), { chapter: 4 })

    const loved = rebase(base, marked(base, 1, 'favorite'), paused(base, 1, { chapter: 4 }))
    assert.deepEqual(carries(loved, 1), ['favorite'])
    assert.equal(markProgress(loved.marks, 'continue').has('1'), false)
  })

  test('a work this browser settled as read is not left ongoing by the other side\'s progress', () => {
    const merged = rebase(base, marked(base, 30, 'read'), paused(base, 30, { chapter: 8 }))
    assert.deepEqual(carries(merged, 30), ['read'])
    assert.equal(merged.marks.continue.progress, '')
  })

  test('progress changed alone is carried from the side that changed it', () => {
    const mine = rebase(base, paused(base, 30, { chapter: 5 }), marked(base, 4, 'good'))
    assert.deepEqual(markProgress(mine.marks, 'continue').get('30'), { chapter: 5 })
    assert.deepEqual(works(mine, 'good'), [4, 10])

    const theirs = rebase(base, marked(base, 4, 'good'), paused(base, 30, { chapter: 7, waitUntil: 20600 }))
    assert.deepEqual(markProgress(theirs.marks, 'continue').get('30'), { chapter: 7, waitUntil: 20600 })

    const both = rebase(base, paused(base, 30, { chapter: 5 }), paused(base, 30, { chapter: 7 }))
    assert.deepEqual(markProgress(both.marks, 'continue').get('30'), { chapter: 5 })
  })

  test('a mark added to the table here arrives with its settings and its works', () => {
    const local = marked({ ...base, marks: addMark(base.marks, 'Reread') }, 60, 'reread')
    const merged = rebase(base, local, marked(base, 4, 'good'))
    assert.deepEqual(merged.marks.reread, local.marks.reread)
    assert.deepEqual(works(merged, 'reread'), [60])
    assert.deepEqual(works(merged, 'good'), [4, 10])
  })

  test('a mark added to the table there arrives with its settings and its works', () => {
    const remote = marked({ ...base, marks: addMark(base.marks, 'Reread') }, 60, 'reread')
    const merged = rebase(base, marked(base, 4, 'good'), remote)
    assert.deepEqual(merged.marks.reread, remote.marks.reread)
    assert.deepEqual(works(merged, 'good'), [4, 10])
  })

  test('a work this browser marked is not also given a mark the other side added', () => {
    const remote = marked({ ...base, marks: addMark(base.marks, 'Reread') }, 1, 'reread')
    const merged = rebase(base, marked(base, 1, 'favorite'), remote)
    assert.deepEqual(carries(merged, 1), ['favorite'])
  })

  test('a mark\'s settings merge field by field, this browser\'s winning a field both changed', () => {
    const local = configured(configured(base, 'favorite', { color: '#111111', label: 'Loved' }), 'bad', { disabled: true })
    const remote = configured(configured(base, 'favorite', { icon: 'mdi/star', label: 'Best' }), 'good', { description: 'would read again' })
    const merged = rebase(base, local, remote)
    assert.deepEqual(merged.marks.favorite, { ...base.marks.favorite, color: '#111111', label: 'Loved', icon: 'mdi/star' })
    assert.equal(merged.marks.bad.disabled, true)
    assert.equal(merged.marks.good.description, 'would read again')
  })

  test('a setting cleared here stays cleared', () => {
    const described = configured(base, 'good', { description: 'would read again' })
    const { description, ...plain } = described.marks.good
    const local = { ...described, marks: { ...described.marks, good: plain } }
    const merged = rebase(described, local, marked(described, 4, 'good'))
    assert.equal('description' in merged.marks.good, false)
    assert.deepEqual(works(merged, 'good'), [4, 10])
  })

  test('the option\'s own fields merge one by one', () => {
    const merged = rebase(base, { ...base, hideMode: 'hide' }, { ...base, enabled: false, hidePriority: 4 })
    assert.equal(merged.hideMode, 'hide')
    assert.equal(merged.enabled, false)
    assert.equal(merged.hidePriority, 4)
    assert.equal(rebase(base, { ...base, enabled: false }, { ...base, hidePriority: 4 }).enabled, false)
  })

  test('a mark the incoming table lacks goes, unless this browser added it', () => {
    const withCustom = marked({ ...base, marks: addMark(base.marks, 'Reread') }, 60, 'reread')
    const merged = rebase(withCustom, marked(withCustom, 4, 'good'), base)
    assert.equal('reread' in merged.marks, false)
    assert.deepEqual(works(merged, 'good'), [4, 10])
  })

  test('a mark with no works of its own gains none', () => {
    const merged = rebase(base, marked(base, 3, 'favorite'), marked(base, 4, 'good'))
    assert.deepEqual(merged.marks.saved, base.marks.saved)
  })

  test('a mark no work changed under here keeps the incoming strings as they are written', () => {
    const remote = configured(base, 'read', { items: '1,1,-5,9' })
    const merged = rebase(base, marked(base, 3, 'favorite'), remote)
    assert.equal(merged.marks.read.items, '1,1,-5,9')
    assert.deepEqual(works(merged, 'favorite'), [3, 20])
  })

  test('against a base with no marks, the works marked on each side are all additions', () => {
    const merged = rebase({ enabled: false, marks: {} }, marked(table(), 1, 'read'), marked(table(), 2, 'good'))
    assert.deepEqual(works(merged, 'read'), [1])
    assert.deepEqual(works(merged, 'good'), [2])
    assert.equal(merged.enabled, true)
  })
  test('a work carrying several marks is not changed by the order the tables list their marks in', () => {
    const stacked = marked(marked(base, 40, 'hot'), 40, 'dark')
    const sorted = JSON.parse(canonicalStringify(stacked))
    const merged = rebase(sorted, marked(stacked, 3, 'favorite'), marked(sorted, 40, 'hot', false))
    assert.deepEqual(carries(merged, 40), ['dark'])
    assert.deepEqual(works(merged, 'favorite'), [3, 20])
  })

  test('a date to wait until, set or cleared alone, is carried from the side that changed it', () => {
    const set = rebase(base, paused(base, 30, { chapter: 3, waitUntil: 20600 }), marked(base, 4, 'good'))
    assert.deepEqual(markProgress(set.marks, 'continue').get('30'), { chapter: 3, waitUntil: 20600 })

    const waiting = paused(base, 30, { chapter: 3, waitUntil: 20600 })
    const cleared = rebase(waiting, paused(waiting, 30, { chapter: 3 }), marked(waiting, 4, 'good'))
    assert.deepEqual(markProgress(cleared.marks, 'continue').get('30'), { chapter: 3 })
  })

  test('progress neither side has left is written as none, not left out', () => {
    const two = paused(base, 31, { chapter: 1 })
    const merged = rebase(two, marked(two, 30, 'continue', false), marked(two, 31, 'continue', false))
    assert.equal(merged.marks.continue.items, '')
    assert.equal(merged.marks.continue.progress, '')
  })

  describe('a mark one table lacks', () => {
    const withCustom = marked({ ...base, marks: addMark(base.marks, 'Reread') }, 60, 'reread')
    const { reread, ...shipped } = withCustom.marks
    const without = { ...withCustom, marks: normalizeMarkOrder(shipped) }

    test('taken out here, it stays out, whatever the other side did with it', () => {
      const merged = rebase(withCustom, marked(without, 4, 'good'), configured(marked(withCustom, 61, 'reread'), 'reread', { label: 'Again' }))
      assert.equal('reread' in merged.marks, false)
      assert.deepEqual(works(merged, 'good'), [4, 10])
    })

    test('taken out there, it stays for the works this browser has marked with it since', () => {
      const merged = rebase(withCustom, marked(withCustom, 61, 'reread'), without)
      assert.deepEqual(merged.marks.reread, { ...withCustom.marks.reread, items: packIds([61]) })
    })

    test('taken out there, it stays with the settings this browser has given it since', () => {
      const merged = rebase(withCustom, configured(withCustom, 'reread', { label: 'Again' }), without)
      assert.equal(merged.marks.reread.label, 'Again')
      assert.deepEqual(works(merged, 'reread'), [])
    })

    test('a table emptied there keeps the works this browser has marked since, each under its mark', () => {
      const merged = rebase(base, marked(base, 4, 'good'), { ...base, marks: {} })
      assert.deepEqual(Object.keys(merged.marks), ['good'])
      assert.deepEqual(works(merged, 'good'), [4])
    })
  })

  test('the same mark added on both sides is one mark, holding the works of both', () => {
    const local = marked({ ...base, marks: addMark(base.marks, 'Reread') }, 60, 'reread')
    const remote = configured(marked({ ...base, marks: addMark(base.marks, 'Reread') }, 61, 'reread'), 'reread', { color: '#222222', description: 'worth it' })
    const merged = rebase(base, configured(local, 'reread', { color: '#111111' }), remote)
    assert.deepEqual(works(merged, 'reread'), [60, 61])
    assert.equal(merged.marks.reread.color, '#111111')
    assert.equal(merged.marks.reread.description, 'worth it')
  })

  test('a mark that comes to hold works on one side holds them in the result', () => {
    const fromThere = rebaseMarks(base, marked(base, 4, 'good'), configured(base, 'saved', { items: packIds([70]) }))
    assert.deepEqual(works(fromThere, 'saved'), [70])

    const fromHere = rebaseMarks(base, configured(base, 'saved', { items: packIds([70]) }), marked(base, 4, 'good'))
    assert.deepEqual(works(fromHere, 'saved'), [70])
    assert.deepEqual(works(fromHere, 'good'), [4, 10])
  })

  describe('the order the marks are shown in', () => {
    const adding = (workMarks, ...labels) => ({ ...workMarks, marks: labels.reduce(addMark, workMarks.marks) })
    const moved = (workMarks, id, delta) => ({ ...workMarks, marks: moveMark(workMarks.marks, id, delta) })
    const shown = workMarks => markIds(workMarks.marks)
    const run = shown(base).filter(id => markIsReorderable(base.marks, id))
    const pinned = shown(base).filter(id => !markIsReorderable(base.marks, id))

    test('a mark added on each side: each has a place, the incoming one first, whatever order the table is written in', () => {
      const merged = rebase(base, adding(base, 'Again'), adding(base, 'Reread'))
      assert.deepEqual(shown(merged), [...run, 'reread', 'again', ...pinned])
      assert.deepEqual(shown(JSON.parse(canonicalStringify(merged))), shown(merged))
    })

    test('one added here and several there: the marks that track progress stay after them all', () => {
      const merged = rebase(base, adding(base, 'Mine'), adding(base, 'One', 'Two', 'Three'))
      assert.deepEqual(shown(merged), [...run, 'one', 'two', 'three', 'mine', ...pinned])
    })

    test('marks moved here stay where this browser put them, with a mark added there after them', () => {
      const local = moved(base, run[0], 2)
      const merged = rebase(base, local, adding(base, 'Reread'))
      assert.deepEqual(shown(merged), [...shown(local).filter(id => run.includes(id)), 'reread', ...pinned])
    })

    test('marks moved on both sides are in this browser\'s order', () => {
      const local = moved(base, run[0], 2)
      assert.deepEqual(shown(rebase(base, local, moved(base, run[3], 1))), shown(local))
    })

    test('marks moved there, with one added here: the incoming order, then the one added', () => {
      const remote = moved(base, run[0], 2)
      const merged = rebase(base, adding(base, 'Mine'), remote)
      assert.deepEqual(shown(merged), [...shown(remote).filter(id => run.includes(id)), 'mine', ...pinned])
    })

    test('an order only one side changed is written as that side wrote it', () => {
      const tied = configured(configured(base, run[1], { order: 0 }), run[2], { order: 0 })
      assert.deepEqual(rebaseMarks(base, marked(base, 4, 'good'), tied).marks[run[2]].order, 0)
      assert.deepEqual(rebaseMarks(base, tied, marked(base, 4, 'good')).marks[run[2]].order, 0)
    })
  })

  test('a table this build reads only part of is the incoming one whole where nothing changed here, and this browser\'s where nothing changed there', () => {
    const { items, ...noItems } = base.marks.read
    const odd = { ...base, marks: { ...base.marks, read: { ...noItems, items: null }, saved: { ...base.marks.saved, progress: '5:1' } } }
    assert.deepEqual(rebaseMarks(base, base, odd), odd)
    assert.deepEqual(rebaseMarks(base, odd, base), odd)
  })
})
