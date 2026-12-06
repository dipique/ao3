import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import { replacementKey, ruleKey, trackedListKey } from '../../src/common/syncKeys.ts'

describe('entry keys', () => {
  test('a rule is what it matches, whatever it does about it', () => {
    const rule = { target: 'freeform', value: 'Fluff', matcher: 'exact', behavior: 'hide' }
    assert.equal(ruleKey(rule), ruleKey({ ...rule, behavior: 'highlight', color: '#fff', priority: 3 }))
    assert.notEqual(ruleKey(rule), ruleKey({ ...rule, value: 'Angst' }))
    assert.notEqual(ruleKey(rule), ruleKey({ ...rule, matcher: 'contains' }))
    assert.notEqual(ruleKey({ target: 'author', value: 'a', matcher: 'exact' }), ruleKey({ target: 'author', value: 'a', pseud: 'b', matcher: 'exact' }))
  })

  test('a text replacement is what it finds', () => {
    assert.equal(replacementKey({ find: 'colour', replace: 'color' }), replacementKey({ find: 'colour', replace: 'hue' }))
    assert.notEqual(replacementKey({ find: 'colour' }), replacementKey({ find: 'Colour' }))
  })

  test('a tracked list is its id, or its query where it has none', () => {
    const list = { id: 'l1', kind: 'text-search', url: '/works/search?work_search%5Bquery%5D=one' }
    assert.equal(trackedListKey(list), trackedListKey({ ...list, url: '/works/search?work_search%5Bquery%5D=two', alias: 'Renamed' }))
    assert.notEqual(trackedListKey(list), trackedListKey({ ...list, id: 'l2' }))
    const { id, ...unrepaired } = list
    assert.notEqual(trackedListKey(unrepaired), trackedListKey(list))
    assert.equal(trackedListKey(unrepaired), trackedListKey({ ...unrepaired, alias: 'Renamed' }))
  })
})
