import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import { SET_PROBLEMS } from '../../src/common/tagConsolidation.ts'
import {
  draftProblems,
  draftSet,
  fixesAt,
  newSynonymConflicts,
  openSetDraft,
  planSetSave,
  setRow,
  withoutSet,
} from '../../src/options_ui/model/tagConsolidation.ts'

const BLOOD = { prime: 'Blood', synonyms: ['Gore'] }
const FLUFF = { prime: 'Fluff', synonyms: ['Fluffy'] }
const defaults = { alwaysShowPriority: 4 }

describe('the set editor draft', () => {
  test('a new set starts with an empty prime and one empty synonym', () => {
    assert.deepEqual(openSetDraft(), { prime: '', synonyms: [''] })
  })

  test('an existing set opens as it is, with a copy of its synonyms', () => {
    const draft = openSetDraft(BLOOD)
    assert.deepEqual(draft, { prime: 'Blood', synonyms: ['Gore'] })
    draft.synonyms.push('x')
    assert.deepEqual(BLOOD.synonyms, ['Gore'])
  })

  test('the stored set is trimmed, with blank synonym slots dropped', () => {
    assert.deepEqual(draftSet({ prime: ' Blood ', synonyms: [' Gore', '', '  '] }), { prime: 'Blood', synonyms: ['Gore'] })
  })
})

describe('draftProblems', () => {
  test('a draft that can be saved has none', () => {
    assert.deepEqual(draftProblems([BLOOD], null, { prime: 'Fluff', synonyms: ['Fluffy', ''] }), [])
  })

  test('names what is wrong with the draft itself', () => {
    assert.deepEqual(draftProblems([], null, { prime: '', synonyms: ['x'] }), [SET_PROBLEMS.primeBlank])
    assert.deepEqual(draftProblems([], null, { prime: 'x', synonyms: [''] }), [SET_PROBLEMS.noSynonyms])
  })

  test('refuses a synonym that is a prime elsewhere, and a prime that is a synonym elsewhere', () => {
    assert.deepEqual(draftProblems([BLOOD], null, { prime: 'Fluff', synonyms: ['Blood'] }), [SET_PROBLEMS.synonymIsPrime('Blood')])
    assert.deepEqual(draftProblems([BLOOD], null, { prime: 'Gore', synonyms: ['Guts'] }), [SET_PROBLEMS.primeIsSynonym('Gore')])
  })

  test('an edited set is weighed in its own place, not beside its old self', () => {
    assert.deepEqual(draftProblems([BLOOD, FLUFF], 0, { prime: 'Blood', synonyms: ['Gore', 'Guts'] }), [])
  })

  test('a problem that was already in the other sets is not the draft\'s', () => {
    const broken = [{ prime: 'A', synonyms: ['B'] }, { prime: 'B', synonyms: ['C'] }]
    assert.deepEqual(draftProblems(broken, null, { prime: 'X', synonyms: ['Y'] }), [])
  })
})

describe('newSynonymConflicts', () => {
  const rules = [
    { target: 'tag', value: 'Gore', matcher: 'exact' },
    { target: 'F', value: 'Guts', matcher: 'exact' },
    { target: 'F', value: 'Guts', matcher: 'contains' },
  ]

  test('lists the exact rules on the draft\'s synonyms', () => {
    assert.deepEqual(newSynonymConflicts(rules, [], null, { prime: 'Blood', synonyms: ['Gore', 'Guts'] }), [0, 1])
  })

  test('leaves out the rules on tags that were synonyms of this set already', () => {
    assert.deepEqual(newSynonymConflicts(rules, [BLOOD], 0, { prime: 'Blood', synonyms: ['Gore', 'Guts'] }), [1])
  })
})

describe('planSetSave', () => {
  const gore = { target: 'F', value: 'Gore', matcher: 'exact', behavior: 'hide' }
  const other = { target: 'tag', value: 'Angst', matcher: 'exact' }

  test('adds a set, pointing its synonyms\' rules at the prime', () => {
    const out = planSetSave({ sets: [FLUFF], rules: [other, gore] }, null, { prime: 'Blood', synonyms: ['Gore', ''] }, new Map([[1, 'retarget']]), defaults)
    assert.deepEqual(out.sets, [FLUFF, BLOOD])
    assert.deepEqual(out.rules, [other, { ...gore, value: 'Blood' }])
  })

  test('replaces an edited set in its place, applying each rule\'s fix', () => {
    const out = planSetSave({ sets: [BLOOD, FLUFF], rules: [gore, other] }, 0, { prime: 'Blood', synonyms: ['Gore', 'Angst'] }, new Map([[1, 'delete']]), defaults)
    assert.deepEqual(out.sets, [{ prime: 'Blood', synonyms: ['Gore', 'Angst'] }, FLUFF])
    assert.deepEqual(out.rules, [gore])
  })
})

describe('fixesAt', () => {
  const a = { target: 'tag', value: 'A', matcher: 'exact' }
  const b = { target: 'tag', value: 'B', matcher: 'exact' }
  const c = { target: 'tag', value: 'C', matcher: 'exact' }

  test('finds each chosen rule where it is now, so a list changed meanwhile fixes the right rules', () => {
    const chosen = new Map([[b, 'delete'], [c, 'retarget']])
    assert.deepEqual([...fixesAt([c, a, b], chosen)], [[2, 'delete'], [0, 'retarget']])
  })

  test('a chosen rule no longer in the list is left out', () => {
    assert.deepEqual([...fixesAt([a], new Map([[b, 'delete']]))], [])
  })
})

describe('the list of sets', () => {
  test('a row names the prime, then its synonyms', () => {
    assert.deepEqual(setRow({ prime: 'Blood', synonyms: ['Gore', 'Blood & Violence'] }), { prime: 'Blood', synonyms: 'Gore, Blood & Violence' })
  })

  test('deleting a set leaves the others in order', () => {
    assert.deepEqual(withoutSet([BLOOD, FLUFF], 0), [FLUFF])
  })
})
