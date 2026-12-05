import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import { isListForm, listRemoval, markForm, planRetryRemovals, removalForm } from '../../src/common/markedForLater.ts'

const AT = Date.UTC(2026, 11, 1)

describe('listRemoval', () => {
  test('a work on AO3 comes off by being marked read', () => {
    assert.deepEqual(listRemoval('11', undefined), { workId: '11', how: 'mark' })
  })

  test('a work AO3 deleted comes off by deleting the history entry that stands for it', () => {
    assert.deepEqual(listRemoval('11', { at: AT, reading: '41742037436' }), { workId: '11', how: 'forget', readingId: '41742037436' })
  })

  test('a deleted work whose history entry isn\'t known comes off this device alone', () => {
    assert.deepEqual(listRemoval('11', { at: AT }), { workId: '11', how: 'local' })
    assert.deepEqual(listRemoval('11', { at: AT, reading: '../other' }), { workId: '11', how: 'local' })
  })
})

describe('planRetryRemovals', () => {
  test('takes off the listed works that carry a read mark, in the list\'s order', () => {
    const plan = planRetryRemovals(['13', '11', '12', '14'], new Set(['11', '13', '99']), new Map())
    assert.deepEqual(plan, [{ workId: '13', how: 'mark' }, { workId: '11', how: 'mark' }])
  })

  test('says how each comes off, deleted or not', () => {
    const deleted = new Map([['11', { at: AT, reading: '5' }], ['12', { at: AT }]])
    const plan = planRetryRemovals(['11', '12', '13'], new Set(['11', '12', '13']), deleted)
    assert.deepEqual(plan, [
      { workId: '11', how: 'forget', readingId: '5' },
      { workId: '12', how: 'local' },
      { workId: '13', how: 'mark' },
    ])
  })

  test('is empty when no listed work is read', () => {
    assert.deepEqual(planRetryRemovals(['11'], new Set(['12']), new Map()), [])
  })
})

describe('removalForm', () => {
  test('marking read is AO3\'s Mark as Read form', () => {
    assert.deepEqual(removalForm({ workId: '11', how: 'mark' }, 'Reader'), { path: '/works/11/mark_as_read', method: 'patch' })
  })

  test('deleting the history entry is the reader\'s Delete from History form', () => {
    assert.deepEqual(removalForm({ workId: '11', how: 'forget', readingId: '5' }, 'Reader'), { path: '/users/Reader/readings/5', method: 'delete' })
  })

  test('a removal on this device alone asks AO3 nothing', () => {
    assert.equal(removalForm({ workId: '11', how: 'local' }, 'Reader'), null)
  })

  test('a user id is put in the path as one segment', () => {
    assert.equal(removalForm({ workId: '11', how: 'forget', readingId: '5' }, 'a/b')?.path, '/users/a%2Fb/readings/5')
  })
})

describe('isListForm', () => {
  test('takes the forms that save, mark read and delete a history entry', () => {
    assert.ok(isListForm(markForm('11', true)))
    assert.ok(isListForm(markForm('11', false)))
    assert.ok(isListForm({ path: '/users/Reader/readings/5', method: 'delete' }))
  })

  test('refuses any other path, or a method the path doesn\'t take', () => {
    for (const form of [
      { path: '/works/11', method: 'delete' },
      { path: '/works/11/mark_as_read', method: 'delete' },
      { path: '/users/Reader/readings/5', method: 'patch' },
      { path: '/users/Reader/readings', method: 'delete' },
      { path: '/users/Reader/works/5', method: 'delete' },
      { path: '//evil.example/works/11/mark_as_read', method: 'patch' },
      { path: '/works/11/mark_as_read?x=1', method: 'patch' },
      null,
      'a string',
      { path: 5, method: 'patch' },
    ])
      assert.equal(isListForm(form), false, JSON.stringify(form))
  })
})
