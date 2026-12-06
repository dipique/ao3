import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import {
  alwaysReplacedBy,
  archiveNamesFor,
  planSynonymRuleFixes,
  replacedRuleNote,
  retargetConflicts,
  SET_PROBLEMS,
  TAG_SET_ACTIONS,
  tagSetIndex,
  validateSets,
} from '../../src/common/tagSets.ts'

const on = sets => tagSetIndex({ enabled: true, sets })
const outputs = list => list.map(o => typeof o === 'string' ? { name: o } : o)

const consolidate = (prime, ...synonyms) => ({ action: 'consolidate', inputs: synonyms, outputs: [{ name: prime }] })
const deduplicate = (prime, ...synonyms) => ({ action: 'deduplicate', inputs: synonyms, outputs: [{ name: prime }] })
const specify = (general, ...specifics) => ({ action: 'specify', inputs: [general], outputs: outputs(specifics) })
const deconstruct = (tag, ...parts) => ({ action: 'deconstruct', inputs: [tag], outputs: outputs(parts) })
const combine = (inputs, results) => ({ action: 'combine', inputs, outputs: outputs(results) })
const transform = (inputs, added) => ({ action: 'transform', inputs, outputs: outputs(added) })

const BLOOD = consolidate('Blood', 'Blood & Violence', 'Gore')
const VIOLENCE = consolidate('Violence', 'Blood & Violence')
const { consolidate: CONSOLIDATE, specify: SPECIFY, deconstruct: DECONSTRUCT, combine: COMBINE } = TAG_SET_ACTIONS

describe('archiveNamesFor', () => {
  test('a Consolidate prime expands into itself and its synonyms', () => {
    assert.deepEqual(archiveNamesFor('blood', on([BLOOD])), ['blood', 'Blood & Violence', 'Gore'])
  })

  test('a Deconstruct component expands into itself and the tag it came from', () => {
    assert.deepEqual(archiveNamesFor('Hurt', on([deconstruct('Hurt/Comfort', 'Hurt', 'Comfort')])), ['Hurt', 'Hurt/Comfort'])
  })

  test('an output of two such sets expands into the inputs of both', () => {
    const index = on([BLOOD, deconstruct('Blood and Guts', 'Blood', 'Guts')])
    assert.deepEqual(archiveNamesFor('Blood', index), ['Blood', 'Blood & Violence', 'Gore', 'Blood and Guts'])
  })

  test('an output reached through several such sets expands into the inputs of each, in the order the sets apply', () => {
    const index = on([consolidate('Gore', 'Guts'), consolidate('Blood', 'Gore'), consolidate('Gore', 'Viscera')])
    assert.deepEqual(archiveNamesFor('Blood', index), ['Blood', 'Gore', 'Guts'])
    assert.deepEqual(archiveNamesFor('Gore', index), ['Gore', 'Guts', 'Viscera'])
  })

  test('outputs of De-duplicate, Specify, Combine and Transform sets go alone', () => {
    const index = on([deduplicate('Angst', 'Sad'), specify('Tree', 'Oak Tree'), combine(['Hurt', 'Comfort'], ['H/C']), transform(['Fluff'], ['Soft'])])
    assert.deepEqual(archiveNamesFor('Angst', index), ['Angst'])
    assert.deepEqual(archiveNamesFor('Oak Tree', index), ['Oak Tree'])
    assert.deepEqual(archiveNamesFor('H/C', index), ['H/C'])
    assert.deepEqual(archiveNamesFor('Soft', index), ['Soft'])
  })

  test('leaves any other tag, or no index, as it is', () => {
    assert.deepEqual(archiveNamesFor('Gore', on([BLOOD])), ['Gore'])
    assert.deepEqual(archiveNamesFor('Blood', null), ['Blood'])
  })
})

describe('alwaysReplacedBy and replacedRuleNote', () => {
  const rule = (value, more = {}) => ({ target: 'tag', value, matcher: 'exact', ...more })

  test('an exact tag rule on a tag a set always removes names what replaces it', () => {
    const index = on([BLOOD, VIOLENCE, deconstruct('Hurt/Comfort', 'Hurt', 'Comfort')])
    assert.deepEqual(alwaysReplacedBy(rule('gore'), index), ['Blood'])
    assert.deepEqual(alwaysReplacedBy(rule('Blood & Violence', { target: 'F' }), index), ['Blood', 'Violence'])
    assert.deepEqual(alwaysReplacedBy(rule('Hurt/Comfort'), index), ['Hurt', 'Comfort'])
  })

  test('a tag a later set can add is not marked: it stays while that set fires', () => {
    const index = on([BLOOD, consolidate('Gore', 'Guts')])
    assert.deepEqual(alwaysReplacedBy(rule('Gore'), index), [])
  })

  test('a tag an earlier set adds is marked: the set that removes it comes after', () => {
    const index = on([consolidate('Gore', 'Guts'), BLOOD])
    assert.deepEqual(alwaysReplacedBy(rule('Gore'), index), ['Blood'])
  })

  test('a tag a later set adds back, and a still later set removes again, names every set that removes it', () => {
    const index = on([consolidate('Blood', 'Gore'), consolidate('Gore', 'Guts'), consolidate('Viscera', 'Gore')])
    assert.deepEqual(alwaysReplacedBy(rule('Gore'), index), ['Blood', 'Viscera'])
  })

  test('a Combine set always removes its input only when it has one', () => {
    assert.deepEqual(alwaysReplacedBy(rule('Hurt'), on([combine(['Hurt', 'Comfort'], ['H/C'])])), [])
    assert.deepEqual(alwaysReplacedBy(rule('Hurt'), on([combine(['Hurt'], ['Pain'])])), ['Pain'])
  })

  test('tags De-duplicate, Specify and Transform sets can leave on a work are not marked', () => {
    const index = on([deduplicate('Angst', 'Sad'), specify('Tree', 'Oak Tree'), transform(['Fluff'], ['Soft'])])
    assert.deepEqual(alwaysReplacedBy(rule('Sad'), index), [])
    assert.deepEqual(alwaysReplacedBy(rule('Tree'), index), [])
    assert.deepEqual(alwaysReplacedBy(rule('Fluff'), index), [])
  })

  test('contains, regex, Hide Tag and non-tag rules are not marked, nor anything without an index', () => {
    const index = on([BLOOD])
    assert.deepEqual(alwaysReplacedBy(rule('Gore', { matcher: 'contains' }), index), [])
    assert.deepEqual(alwaysReplacedBy(rule('Gore', { matcher: 'regex' }), index), [])
    assert.deepEqual(alwaysReplacedBy(rule('Gore', { behavior: 'hideFilter' }), index), [])
    assert.deepEqual(alwaysReplacedBy(rule('Gore', { target: 'author' }), index), [])
    assert.deepEqual(alwaysReplacedBy(rule('Blood'), index), [])
    assert.deepEqual(alwaysReplacedBy(rule('Gore'), null), [])
  })

  test('the note names every replacing tag', () => {
    const note = replacedRuleNote(['Blood', 'Violence'])
    assert.ok(note.includes('Blood') && note.includes('Violence'))
  })
})

describe('retargetConflicts', () => {
  const rules = [
    { target: 'tag', value: 'Gore', matcher: 'exact' },
    { target: 'F', value: 'blood & violence', matcher: 'exact', behavior: 'collapse' },
    { target: 'tag', value: 'Gore', matcher: 'contains' },
    { target: 'tag', value: 'Gore', matcher: 'regex' },
    { target: 'author', value: 'Gore', matcher: 'exact' },
    { target: 'tag', value: 'Blood', matcher: 'exact' },
    { target: 'tag', value: 'Gore', matcher: 'exact', behavior: 'hideFilter' },
  ]

  test('for an action that retargets, finds exact tag rules, typed or any-tag, on the inputs', () => {
    assert.deepEqual(retargetConflicts(rules, BLOOD), [0, 1])
  })

  test('for an action that doesn\'t, finds none', () => {
    assert.deepEqual(retargetConflicts(rules, deconstruct('Gore', 'Red', 'Wet')), [])
    assert.deepEqual(retargetConflicts(rules, deduplicate('Blood', 'Gore')), [])
    assert.deepEqual(retargetConflicts(rules, specify('Gore', 'Red Gore')), [])
  })
})

describe('planSynonymRuleFixes', () => {
  const defaults = { alwaysShowPriority: 4 }
  const gore = { target: 'F', value: 'Gore', matcher: 'exact', behavior: 'hide', priority: 2 }
  const other = { target: 'tag', value: 'Fluff', matcher: 'exact', behavior: 'highlight' }

  test('points a rule at the target, keeping its target, matcher and behaviour', () => {
    const out = planSynonymRuleFixes([other, gore], 'Blood', new Map([[1, 'retarget']]), defaults)
    assert.deepEqual(out, [other, { ...gore, value: 'Blood' }])
  })

  test('deletes a rule, or keeps it as it is', () => {
    assert.deepEqual(planSynonymRuleFixes([other, gore], 'Blood', new Map([[1, 'delete']]), defaults), [other])
    assert.deepEqual(planSynonymRuleFixes([other, gore], 'Blood', new Map([[1, 'keep']]), defaults), [other, gore])
  })

  test('merges with an exact rule on the target of the same target and behaviour, keeping the higher priority', () => {
    const prime = { target: 'F', value: 'Blood', matcher: 'exact', behavior: 'hide', color: 'red' }
    const out = planSynonymRuleFixes([prime, other, gore], 'Blood', new Map([[2, 'retarget']]), defaults)
    assert.deepEqual(out, [{ ...prime, priority: 2 }, other])
  })

  test('keeps the existing rule\'s priority when it is the higher, defaults included', () => {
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

describe('validateSets', () => {
  const problems = sets => validateSets(sets).map(({ set, message }) => [set, message])

  test('accepts well-formed sets of every action, split tags and shared primes included', () => {
    assert.deepEqual(problems([
      BLOOD,
      VIOLENCE,
      consolidate('blood', 'Guts'),
      deduplicate('Angst', 'Sad'),
      specify('Tree', 'Oak Tree', 'Maple Tree'),
      deconstruct('Harry/Draco', { name: 'Harry', type: 'C' }, 'Draco'),
      combine(['Hurt', 'Comfort'], [{ name: 'H/C', type: 'R' }]),
      transform(['Fluff', 'Humor'], ['Crack', 'Soft']),
    ]), [])
  })

  test('refuses an empty list, named for the list', () => {
    assert.deepEqual(problems([consolidate('Blood')]), [[0, SET_PROBLEMS.empty(CONSOLIDATE.inputs)]])
    assert.deepEqual(problems([{ action: 'consolidate', inputs: ['Gore'], outputs: [] }]), [[0, SET_PROBLEMS.empty(CONSOLIDATE.outputs)]])
    assert.deepEqual(problems([consolidate(' ', 'Gore')]), [[0, SET_PROBLEMS.empty(CONSOLIDATE.outputs)]])
  })

  test('refuses a blank entry in a list that holds several', () => {
    assert.deepEqual(problems([consolidate('Blood', 'Gore', '')]), [[0, SET_PROBLEMS.blank(CONSOLIDATE.inputs)]])
  })

  test('refuses more than one tag in a list that holds one', () => {
    assert.deepEqual(problems([deconstruct('Blood', 'Red')].map(s => ({ ...s, inputs: ['Blood', 'Gore'] }))), [[0, SET_PROBLEMS.tooMany(DECONSTRUCT.inputs)]])
    assert.deepEqual(problems([{ ...BLOOD, outputs: outputs(['Blood', 'Red']) }]), [[0, SET_PROBLEMS.tooMany(CONSOLIDATE.outputs)]])
    assert.deepEqual(problems([{ ...specify('Tree', 'Oak Tree'), inputs: ['Tree', 'Plant'] }]), [[0, SET_PROBLEMS.tooMany(SPECIFY.inputs)]])
  })

  test('refuses a tag listed twice, or in both lists', () => {
    assert.deepEqual(problems([consolidate('a', 'b', ' B')]), [[0, SET_PROBLEMS.duplicate('B')]])
    assert.deepEqual(problems([consolidate('a', 'A')]), [[0, SET_PROBLEMS.inBothLists('a')]])
    assert.deepEqual(problems([transform(['Fluff'], ['fluff'])]), [[0, SET_PROBLEMS.inBothLists('fluff')]])
  })

  test('accepts a tag that is an output of one set and an input of another, either way round', () => {
    assert.deepEqual(problems([BLOOD, consolidate('Gore', 'Guts'), consolidate('Viscera', 'Blood')]), [])
    assert.deepEqual(problems([consolidate('Blood', 'Gore'), consolidate('Gore', 'Blood')]), [])
    assert.deepEqual(problems([deconstruct('Hurt/Comfort', 'Hurt', 'Comfort'), combine(['Hurt', 'Comfort'], ['H/C']), transform(['H/C'], ['Soft'])]), [])
  })

  test('refuses an own type where the action doesn\'t allow one, or a fixed type', () => {
    assert.deepEqual(problems([{ ...BLOOD, outputs: [{ name: 'Blood', type: 'C' }] }]), [[0, SET_PROBLEMS.typeNotAllowed('Blood', CONSOLIDATE)]])
    assert.deepEqual(problems([combine(['Hurt', 'Comfort'], [{ name: 'H/C', type: 'r' }])]), [[0, SET_PROBLEMS.badType('H/C')]])
    assert.deepEqual(problems([combine(['Hurt', 'Comfort'], [{ name: 'H/C', type: 'w' }])]), [[0, SET_PROBLEMS.badType('H/C')]])
    assert.ok(COMBINE.outputs.allowTagTypeMixing)
  })

  test('refuses a set identical to an earlier one', () => {
    assert.deepEqual(problems([BLOOD, consolidate('blood', 'gore', 'Blood & Violence')]), [[1, SET_PROBLEMS.duplicateSet]])
  })

  test('refuses an unknown action', () => {
    assert.deepEqual(problems([{ action: 'merge', inputs: ['a'], outputs: [{ name: 'b' }] }]), [[0, SET_PROBLEMS.unknownAction]])
    assert.deepEqual(problems([{ action: 'toString', inputs: ['a'], outputs: [{ name: 'b' }] }]), [[0, SET_PROBLEMS.unknownAction]])
  })
})
