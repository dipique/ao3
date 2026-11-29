import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import {
  archiveNamesFor,
  consolidateTags,
  consolidationIndex,
  consolidationIndexFor,
  originalTagsHover,
  planSynonymRuleFixes,
  SET_PROBLEMS,
  synonymPrimesOf,
  synonymRuleConflicts,
  synonymRuleNote,
  validateSets,
} from '../../src/common/tagConsolidation.ts'

const on = sets => consolidationIndex({ enabled: true, sets })
const names = tags => tags.map(tag => tag.name)

const BLOOD = { prime: 'Blood', synonyms: ['Blood & Violence', 'Gore'] }
const VIOLENCE = { prime: 'Violence', synonyms: ['Blood & Violence'] }

describe('consolidationIndex', () => {
  test('is null when the setting is off or holds nothing usable', () => {
    assert.equal(consolidationIndex({ enabled: false, sets: [BLOOD] }), null)
    assert.equal(consolidationIndex({ enabled: true, sets: [] }), null)
    assert.equal(consolidationIndex({ enabled: true, sets: [{ prime: ' ', synonyms: ['x'] }] }), null)
    assert.equal(consolidationIndex({ enabled: true, sets: [{ prime: 'x', synonyms: [] }] }), null)
  })

  test('is cached per options object', () => {
    const options = { tagConsolidation: { enabled: true, sets: [BLOOD] } }
    assert.equal(consolidationIndexFor(options), consolidationIndexFor(options))
    assert.notEqual(consolidationIndexFor(options), consolidationIndexFor({ ...options }))
  })
})

describe('consolidateTags', () => {
  test('leaves tags alone without an index', () => {
    const tags = [{ name: 'Gore', type: 'F' }]
    assert.deepEqual(consolidateTags(tags, null), tags)
  })

  test('a prime on the work keeps its place and type, and absorbs its synonyms', () => {
    const tags = [
      { name: 'Gore', type: 'F' },
      { name: 'Fluff', type: 'F' },
      { name: 'Blood', type: 'C', href: '/tags/Blood/works' },
      { name: 'Blood & Violence', type: 'F' },
    ]
    const out = consolidateTags(tags, on([BLOOD]))
    assert.deepEqual(names(out), ['Fluff', 'Blood'])
    assert.deepEqual(out[1], { name: 'Blood', type: 'C', href: '/tags/Blood/works', originals: ['Gore', 'Blood', 'Blood & Violence'] })
  })

  test('two synonyms of one absent prime become one prime, in the first synonym\'s place and type', () => {
    const tags = [
      { name: 'Fluff', type: 'F' },
      { name: 'Gore', type: 'C' },
      { name: 'Blood & Violence', type: 'F' },
    ]
    const out = consolidateTags(tags, on([BLOOD]))
    assert.deepEqual(out, [
      { name: 'Fluff', type: 'F' },
      { name: 'Blood', type: 'C', originals: ['Gore', 'Blood & Violence'] },
    ])
  })

  test('a split tag becomes each of its primes', () => {
    const out = consolidateTags([{ name: 'Blood & Violence', type: 'F' }], on([BLOOD, VIOLENCE]))
    assert.deepEqual(out, [
      { name: 'Blood', type: 'F', originals: ['Blood & Violence'] },
      { name: 'Violence', type: 'F', originals: ['Blood & Violence'] },
    ])
  })

  test('a split tag whose prime is on the work inserts only the other prime', () => {
    const tags = [{ name: 'Blood & Violence', type: 'F' }, { name: 'Blood', type: 'F' }]
    const out = consolidateTags(tags, on([BLOOD, VIOLENCE]))
    assert.deepEqual(names(out), ['Violence', 'Blood'])
    assert.deepEqual(out[1].originals, ['Blood & Violence', 'Blood'])
  })

  test('names match trimmed and ignoring case; the prime takes the set\'s spelling', () => {
    const out = consolidateTags([{ name: '  gore ', type: 'F' }], on([{ prime: 'Blood', synonyms: [' GORE'] }]))
    assert.deepEqual(names(out), ['Blood'])
  })

  test('rating and category tags are left alone', () => {
    const tags = [{ name: 'Explicit', type: 'r' }, { name: 'F/F', type: 'c' }]
    const out = consolidateTags(tags, on([{ prime: 'Mature', synonyms: ['Explicit', 'F/F'] }]))
    assert.deepEqual(out, tags)
  })

  test('a prime listed twice on a work is shown once', () => {
    const tags = [{ name: 'Blood', type: 'C' }, { name: 'Blood', type: 'F' }, { name: 'Gore', type: 'F' }]
    const out = consolidateTags(tags, on([BLOOD]))
    assert.deepEqual(names(out), ['Blood'])
    assert.equal(out[0].type, 'C')
  })

  test('is idempotent', () => {
    const tags = [
      { name: 'Blood & Violence', type: 'F' },
      { name: 'Fluff', type: 'F' },
      { name: 'Gore', type: 'F' },
    ]
    const index = on([BLOOD, VIOLENCE])
    const once = consolidateTags(tags, index)
    assert.deepEqual(consolidateTags(once, index), once)
  })

  test('a synced setting with one prime in two sets reads as one set of both', () => {
    const index = on([{ prime: 'Blood', synonyms: ['Gore'] }, { prime: 'blood', synonyms: ['Guts'] }])
    assert.deepEqual(consolidateTags([{ name: 'Guts', type: 'F' }, { name: 'Gore', type: 'F' }], index), [
      { name: 'Blood', type: 'F', originals: ['Guts', 'Gore'] },
    ])
  })

  test('a tag that is both a prime and a synonym stays a prime', () => {
    const index = on([BLOOD, { prime: 'Gore', synonyms: ['Guts'] }, { prime: 'Viscera', synonyms: ['Blood'] }])
    const out = consolidateTags([{ name: 'Gore', type: 'F' }, { name: 'Blood', type: 'F' }], index)
    assert.deepEqual(names(out), ['Gore', 'Blood'])
  })
})

describe('archiveNamesFor', () => {
  test('expands a prime into itself and its synonyms', () => {
    assert.deepEqual(archiveNamesFor('blood', on([BLOOD])), ['blood', 'Blood & Violence', 'Gore'])
  })

  test('leaves any other tag, or no index, as it is', () => {
    assert.deepEqual(archiveNamesFor('Gore', on([BLOOD])), ['Gore'])
    assert.deepEqual(archiveNamesFor('Blood', null), ['Blood'])
  })
})

describe('originalTagsHover', () => {
  test('names the tags a prime replaced', () => {
    assert.equal(originalTagsHover('Blood', ['Gore', 'Blood']), 'Original tag(s): Gore, Blood')
    assert.equal(originalTagsHover('Blood', ['Gore']), 'Original tag(s): Gore')
  })

  test('says nothing when the prime replaced nothing', () => {
    assert.equal(originalTagsHover('Blood', ['Blood']), null)
    assert.equal(originalTagsHover('Blood', undefined), null)
  })
})

describe('validateSets', () => {
  const problems = sets => validateSets(sets).map(({ set, message }) => [set, message])

  test('accepts well-formed sets, split tags included', () => {
    assert.deepEqual(problems([BLOOD, VIOLENCE]), [])
  })

  test('refuses a blank prime or synonym, and a set with no synonyms', () => {
    assert.deepEqual(problems([{ prime: ' ', synonyms: ['a'] }]), [[0, SET_PROBLEMS.primeBlank]])
    assert.deepEqual(problems([{ prime: 'a', synonyms: ['b', ''] }]), [[0, SET_PROBLEMS.synonymBlank]])
    assert.deepEqual(problems([{ prime: 'a', synonyms: [] }]), [[0, SET_PROBLEMS.noSynonyms]])
  })

  test('refuses a synonym listed twice, or equal to its own prime', () => {
    assert.deepEqual(problems([{ prime: 'a', synonyms: ['b', ' B'] }]), [[0, SET_PROBLEMS.synonymDuplicate('B')]])
    assert.deepEqual(problems([{ prime: 'a', synonyms: ['A'] }]), [[0, SET_PROBLEMS.synonymIsOwnPrime('A')]])
  })

  test('refuses the same prime in two sets', () => {
    assert.deepEqual(problems([BLOOD, { prime: 'blood', synonyms: ['x'] }]), [[1, SET_PROBLEMS.primeDuplicate('blood')]])
  })

  test('refuses a tag that is both a prime and a synonym', () => {
    assert.deepEqual(
      problems([BLOOD, { prime: 'Gore', synonyms: ['Guts'] }]),
      [[0, SET_PROBLEMS.synonymIsPrime('Gore')], [1, SET_PROBLEMS.primeIsSynonym('Gore')]],
    )
  })
})

describe('synonymRuleConflicts', () => {
  test('finds exact tag rules, typed or any-tag, on the set\'s synonyms', () => {
    const rules = [
      { target: 'tag', value: 'Gore', matcher: 'exact' },
      { target: 'F', value: 'blood & violence', matcher: 'exact', behavior: 'collapse' },
      { target: 'tag', value: 'Gore', matcher: 'contains' },
      { target: 'tag', value: 'Gore', matcher: 'regex' },
      { target: 'author', value: 'Gore', matcher: 'exact' },
      { target: 'tag', value: 'Blood', matcher: 'exact' },
      { target: 'tag', value: 'Gore', matcher: 'exact', behavior: 'hideFilter' },
    ]
    assert.deepEqual(synonymRuleConflicts(rules, BLOOD), [0, 1])
  })
})

describe('planSynonymRuleFixes', () => {
  const defaults = { alwaysShowPriority: 4 }
  const gore = { target: 'F', value: 'Gore', matcher: 'exact', behavior: 'hide', priority: 2 }
  const other = { target: 'tag', value: 'Fluff', matcher: 'exact', behavior: 'highlight' }

  test('points a rule at the prime, keeping its target, matcher and behaviour', () => {
    const out = planSynonymRuleFixes([other, gore], 'Blood', new Map([[1, 'retarget']]), defaults)
    assert.deepEqual(out, [other, { ...gore, value: 'Blood' }])
  })

  test('deletes a rule, or keeps it as it is', () => {
    assert.deepEqual(planSynonymRuleFixes([other, gore], 'Blood', new Map([[1, 'delete']]), defaults), [other])
    assert.deepEqual(planSynonymRuleFixes([other, gore], 'Blood', new Map([[1, 'keep']]), defaults), [other, gore])
  })

  test('merges with an exact rule on the prime of the same target and behaviour, keeping the higher priority', () => {
    const prime = { target: 'F', value: 'Blood', matcher: 'exact', behavior: 'hide', color: 'red' }
    const out = planSynonymRuleFixes([prime, other, gore], 'Blood', new Map([[2, 'retarget']]), defaults)
    assert.deepEqual(out, [{ ...prime, priority: 2 }, other])
  })

  test('keeps the prime rule\'s priority when it is the higher, defaults included', () => {
    const prime = { target: 'F', value: 'Blood', matcher: 'exact', behavior: 'invert' }
    const weak = { target: 'F', value: 'Gore', matcher: 'exact', behavior: 'invert', priority: 1 }
    const out = planSynonymRuleFixes([prime, weak], 'Blood', new Map([[1, 'retarget']]), defaults)
    assert.deepEqual(out, [prime])
  })

  test('two retargeted rules of one target and behaviour merge into one', () => {
    const violence = { target: 'F', value: 'Blood & Violence', matcher: 'exact', behavior: 'hide', priority: 5 }
    const out = planSynonymRuleFixes([gore, violence], 'Blood', new Map([[0, 'retarget'], [1, 'retarget']]), defaults)
    assert.deepEqual(out, [{ ...gore, value: 'Blood', priority: 5 }])
  })

  test('does not merge across targets or behaviours', () => {
    const prime = { target: 'tag', value: 'Blood', matcher: 'exact', behavior: 'collapse' }
    const out = planSynonymRuleFixes([prime, gore], 'Blood', new Map([[1, 'retarget']]), defaults)
    assert.deepEqual(out, [prime, { ...gore, value: 'Blood' }])
  })
})

describe('synonymPrimesOf and synonymRuleNote', () => {
  const index = on([BLOOD, VIOLENCE])

  test('an exact tag rule on a synonym names its primes', () => {
    assert.deepEqual(synonymPrimesOf({ target: 'tag', value: 'gore', matcher: 'exact' }, index), ['Blood'])
    assert.deepEqual(synonymPrimesOf({ target: 'F', value: 'Blood & Violence', matcher: 'exact' }, index), ['Blood', 'Violence'])
  })

  test('contains, regex and non-tag rules are not marked, nor anything when consolidation is off', () => {
    assert.deepEqual(synonymPrimesOf({ target: 'tag', value: 'Gore', matcher: 'contains' }, index), [])
    assert.deepEqual(synonymPrimesOf({ target: 'tag', value: 'Gore', matcher: 'regex' }, index), [])
    assert.deepEqual(synonymPrimesOf({ target: 'author', value: 'Gore', matcher: 'exact' }, index), [])
    assert.deepEqual(synonymPrimesOf({ target: 'tag', value: 'Blood', matcher: 'exact' }, index), [])
    assert.deepEqual(synonymPrimesOf({ target: 'tag', value: 'Gore', matcher: 'exact' }, null), [])
  })

  test('a Hide Tag rule on a synonym is not marked: it still hides the synonym\'s row in AO3\'s sidebar', () => {
    assert.deepEqual(synonymPrimesOf({ target: 'tag', value: 'Gore', matcher: 'exact', behavior: 'hideFilter' }, index), [])
  })

  test('the note names every prime', () => {
    const note = synonymRuleNote(['Blood', 'Violence'])
    assert.ok(note.includes('Blood') && note.includes('Violence'))
  })
})
