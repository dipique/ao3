import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import { SET_PROBLEMS, TAG_SET_ACTIONS } from '../../src/common/tagSets.ts'
import {
  addSlotLabel,
  draftProblems,
  draftSet,
  findSet,
  fixesAt,
  moveSet,
  newRetargetConflicts,
  openSetDraft,
  OUTPUT_TYPE_CHOICES,
  planSetSave,
  retargetTarget,
  rulesStep,
  SET_ORDER_OFF,
  setOrderOff,
  setRow,
  shownSets,
  showsSlotList,
  withoutSet,
} from '../../src/options_ui/model/tagSets.ts'

const consolidate = (prime, synonyms) => ({ action: 'consolidate', inputs: synonyms, outputs: [{ name: prime }] })
const BLOOD = consolidate('Blood', ['Gore'])
const FLUFF = consolidate('Fluff', ['Fluffy'])
const DRARRY = { action: 'deconstruct', inputs: ['Harry/Draco'], outputs: [{ name: 'Harry Potter', type: 'C' }, { name: 'Draco Malfoy' }] }
const { inputs: SYNONYMS, outputs: PRIME } = TAG_SET_ACTIONS.consolidate
const defaults = { alwaysShowPriority: 4 }

describe('the set editor draft', () => {
  test('a new set starts as Consolidate, with one empty slot in each list', () => {
    assert.deepEqual(openSetDraft(), { action: 'consolidate', inputs: [''], outputs: [{ name: '', type: null }] })
  })

  test('an existing set opens as it is, its outputs with their types, as copies', () => {
    const draft = openSetDraft(DRARRY)
    assert.deepEqual(draft, {
      action: 'deconstruct',
      inputs: ['Harry/Draco'],
      outputs: [{ name: 'Harry Potter', type: 'C' }, { name: 'Draco Malfoy', type: null }],
    })
    draft.inputs.push('x')
    draft.outputs[0].name = 'y'
    assert.deepEqual(DRARRY.inputs, ['Harry/Draco'])
    assert.equal(DRARRY.outputs[0].name, 'Harry Potter')
  })

  test('the stored set is trimmed, with blank slots dropped, and an output\'s own type stored only when it has one', () => {
    assert.deepEqual(draftSet({ action: 'consolidate', inputs: [' Gore', '', '  '], outputs: [{ name: ' Blood ', type: null }, { name: ' ', type: null }] }), BLOOD)
    assert.deepEqual(draftSet(openSetDraft(DRARRY)), DRARRY)
  })

  test('a type is dropped on save when the action gives its outputs no types of their own', () => {
    assert.deepEqual(draftSet({ ...openSetDraft(DRARRY), action: 'consolidate' }), {
      action: 'consolidate',
      inputs: ['Harry/Draco'],
      outputs: [{ name: 'Harry Potter' }, { name: 'Draco Malfoy' }],
    })
  })

  test('the type choices start with the tag it replaces, then the types an output may have', () => {
    assert.deepEqual(OUTPUT_TYPE_CHOICES.map(choice => choice.value), [null, 'f', 'R', 'C', 'F'])
  })
})

describe('draftProblems', () => {
  test('a draft that can be saved has none', () => {
    assert.deepEqual(draftProblems([BLOOD], null, { action: 'consolidate', inputs: ['Fluffy', ''], outputs: [{ name: 'Fluff', type: null }] }), [])
  })

  test('names what is wrong with the draft itself, in the words of its action\'s lists', () => {
    assert.deepEqual(draftProblems([], null, { action: 'consolidate', inputs: ['x'], outputs: [{ name: '', type: null }] }), [SET_PROBLEMS.empty(PRIME)])
    assert.deepEqual(draftProblems([], null, { action: 'consolidate', inputs: [''], outputs: [{ name: 'x', type: null }] }), [SET_PROBLEMS.empty(SYNONYMS)])
  })

  test('changing the action keeps every entry, and reports the ones the new action has no room for', () => {
    const draft = { ...openSetDraft(DRARRY), action: 'consolidate' }
    assert.deepEqual(draft.outputs.map(o => o.name), ['Harry Potter', 'Draco Malfoy'])
    assert.deepEqual(draftProblems([], null, draft), [SET_PROBLEMS.tooMany(PRIME)])
  })

  test('accepts a synonym that is a prime elsewhere, and a prime that is a synonym elsewhere', () => {
    assert.deepEqual(draftProblems([BLOOD], null, { action: 'consolidate', inputs: ['Blood'], outputs: [{ name: 'Fluff', type: null }] }), [])
    assert.deepEqual(draftProblems([BLOOD], null, { action: 'consolidate', inputs: ['Guts'], outputs: [{ name: 'Gore', type: null }] }), [])
  })

  test('an edited set is weighed in its own place, not beside its old self', () => {
    assert.deepEqual(draftProblems([BLOOD, FLUFF], 0, { action: 'consolidate', inputs: ['Gore', 'Guts'], outputs: [{ name: 'Blood', type: null }] }), [])
  })

  test('a problem that was already in the other sets is not the draft\'s', () => {
    const broken = [consolidate('A', ['B']), consolidate('a', ['b'])]
    assert.deepEqual(draftProblems(broken, null, { action: 'consolidate', inputs: ['Y'], outputs: [{ name: 'X', type: null }] }), [])
  })
})

describe('findSet', () => {
  test('finds the set itself, or failing that the first set with the same contents', () => {
    const copy = structuredClone(BLOOD)
    const sets = [FLUFF, BLOOD, copy]
    assert.equal(findSet(sets, copy), 2)
    assert.equal(findSet([FLUFF, copy], BLOOD), 1)
  })

  test('two sets sharing a prime are told apart by the rest of what they hold', () => {
    const other = consolidate('Blood', ['Guts'])
    assert.equal(findSet([structuredClone(BLOOD), structuredClone(other)], other), 1)
  })

  test('a set no longer in the list is not found', () => {
    assert.equal(findSet([FLUFF], BLOOD), null)
  })
})

describe('newRetargetConflicts', () => {
  const rules = [
    { target: 'tag', value: 'Gore', matcher: 'exact' },
    { target: 'F', value: 'Guts', matcher: 'exact' },
    { target: 'F', value: 'Guts', matcher: 'contains' },
    { target: 'R', value: 'Harry/Draco', matcher: 'exact' },
  ]

  test('lists the exact rules on a Consolidate draft\'s synonyms', () => {
    assert.deepEqual(newRetargetConflicts(rules, [], null, { action: 'consolidate', inputs: ['Gore', 'Guts'], outputs: [{ name: 'Blood', type: null }] }), [0, 1])
  })

  test('leaves out the rules on tags that were synonyms of this set already', () => {
    assert.deepEqual(newRetargetConflicts(rules, [BLOOD], 0, { action: 'consolidate', inputs: ['Gore', 'Guts'], outputs: [{ name: 'Blood', type: null }] }), [1])
  })

  test('a set whose action moves no rules has none, and becoming Consolidate weighs every input afresh', () => {
    assert.deepEqual(newRetargetConflicts(rules, [], null, openSetDraft(DRARRY)), [])
    const deconstructGore = { action: 'deconstruct', inputs: ['Gore'], outputs: [{ name: 'Blood' }] }
    assert.deepEqual(newRetargetConflicts(rules, [deconstructGore], 0, { action: 'consolidate', inputs: ['Gore'], outputs: [{ name: 'Blood', type: null }] }), [0])
  })
})

describe('planSetSave', () => {
  const gore = { target: 'F', value: 'Gore', matcher: 'exact', behavior: 'hide' }
  const other = { target: 'tag', value: 'Angst', matcher: 'exact' }

  test('adds a set, pointing its synonyms\' rules at the prime', () => {
    const out = planSetSave({ sets: [FLUFF], rules: [other, gore] }, null, { action: 'consolidate', inputs: ['Gore', ''], outputs: [{ name: 'Blood', type: null }] }, new Map([[1, 'retarget']]), defaults)
    assert.deepEqual(out.sets, [FLUFF, BLOOD])
    assert.deepEqual(out.rules, [other, { ...gore, value: 'Blood' }])
  })

  test('replaces an edited set in its place, applying each rule\'s fix', () => {
    const out = planSetSave({ sets: [BLOOD, FLUFF], rules: [gore, other] }, 0, { action: 'consolidate', inputs: ['Gore', 'Angst'], outputs: [{ name: 'Blood', type: null }] }, new Map([[1, 'delete']]), defaults)
    assert.deepEqual(out.sets, [consolidate('Blood', ['Gore', 'Angst']), FLUFF])
    assert.deepEqual(out.rules, [gore])
  })

  test('a set whose action moves no rules leaves them as they are', () => {
    const out = planSetSave({ sets: [], rules: [gore] }, null, { action: 'deconstruct', inputs: ['Gore'], outputs: [{ name: 'Blood', type: null }] }, new Map([[0, 'retarget']]), defaults)
    assert.deepEqual(out.sets, [{ action: 'deconstruct', inputs: ['Gore'], outputs: [{ name: 'Blood' }] }])
    assert.deepEqual(out.rules, [gore])
  })
})

describe('retargetTarget', () => {
  test('is the first output the set saves, past any blank slot', () => {
    assert.equal(retargetTarget({ action: 'consolidate', inputs: ['Gore'], outputs: [{ name: ' ', type: null }, { name: ' Blood ', type: null }] }), 'Blood')
    assert.equal(retargetTarget(openSetDraft()), '')
  })
})

describe('rulesStep', () => {
  const a = { value: 'A' }
  const b = { value: 'B' }

  test('rules to ask about are listed, each pointed at the target unless already chosen', () => {
    assert.deepEqual(rulesStep(null, [a, b], new Map([[b, 'delete']])), { ask: [a, b], fixes: new Map([[a, 'retarget'], [b, 'delete']]) })
  })

  test('the rules asked about, unchanged, are saved with the choices made', () => {
    assert.deepEqual(rulesStep([a, b], [a, b], new Map([[a, 'keep'], [b, 'delete']])), { fixes: new Map([[a, 'keep'], [b, 'delete']]) })
  })

  test('a rule gone or new since they were asked about asks again', () => {
    assert.deepEqual(rulesStep([a, b], [a], new Map([[a, 'keep'], [b, 'delete']])), { ask: [a], fixes: new Map([[a, 'keep']]) })
  })

  test('with nothing to ask about, nothing chosen earlier is applied', () => {
    assert.deepEqual(rulesStep(null, [], new Map([[a, 'delete']])), { fixes: new Map() })
    assert.deepEqual(rulesStep([a], [], new Map([[a, 'delete']])), { fixes: new Map() })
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
  test('a row names the action, then the inputs and the outputs', () => {
    assert.deepEqual(setRow(consolidate('Blood', ['Gore', 'Blood & Violence'])), { action: TAG_SET_ACTIONS.consolidate.label, inputs: 'Gore, Blood & Violence', outputs: 'Blood' })
    assert.deepEqual(setRow(DRARRY), { action: TAG_SET_ACTIONS.deconstruct.label, inputs: 'Harry/Draco', outputs: 'Harry Potter, Draco Malfoy' })
  })

  test('a set with an action this build doesn\'t know is named by it', () => {
    assert.equal(setRow({ action: 'future', inputs: ['A'], outputs: [{ name: 'B' }] }).action, 'future')
  })

  test('the button adding a slot names one entry of its list, with the article it takes', () => {
    assert.match(addSlotLabel(TAG_SET_ACTIONS.consolidate.inputs), /\ba synonym$/)
    assert.match(addSlotLabel({ ...TAG_SET_ACTIONS.combine.outputs, itemName: 'output tag' }), /\ban output tag$/)
  })

  test('a list shows its slots as a list, with add and remove, when it takes several or holds more than it may', () => {
    assert.equal(showsSlotList(TAG_SET_ACTIONS.consolidate.inputs, 1), true)
    assert.equal(showsSlotList(TAG_SET_ACTIONS.consolidate.outputs, 1), false)
    assert.equal(showsSlotList(TAG_SET_ACTIONS.consolidate.outputs, 2), true, 'extras left by a change of action can be removed')
    assert.equal(showsSlotList(undefined, 1), true, 'an action this build doesn\'t know shows every slot')
  })

  test('deleting a set leaves the others in order', () => {
    assert.deepEqual(withoutSet([BLOOD, FLUFF], 0), [FLUFF])
  })
})

describe('rearranging and searching the sets', () => {
  const SETS = [BLOOD, FLUFF, DRARRY]

  test('moving a set one place swaps it with its neighbour', () => {
    assert.deepEqual(moveSet(SETS, 2, -1), [BLOOD, DRARRY, FLUFF])
    assert.deepEqual(moveSet(SETS, 0, 1), [FLUFF, BLOOD, DRARRY])
    assert.deepEqual(SETS, [BLOOD, FLUFF, DRARRY], 'the list given is left as it was')
  })

  test('a move past either end hands back the list itself', () => {
    assert.equal(moveSet(SETS, 0, -1), SETS)
    assert.equal(moveSet(SETS, 2, 1), SETS)
    assert.equal(moveSet(SETS, 5, -1), SETS)
  })

  test('a search keeps the sets whose action, inputs or outputs hold every term, by their places in the list', () => {
    assert.deepEqual(shownSets(SETS, ''), [0, 1, 2])
    assert.deepEqual(shownSets(SETS, 'gore'), [0])
    assert.deepEqual(shownSets(SETS, 'MALFOY'), [2])
    assert.deepEqual(shownSets(SETS, TAG_SET_ACTIONS.deconstruct.label), [2])
    assert.deepEqual(shownSets(SETS, 'fluff blood'), [])
  })

  test('the order buttons are inert while a search is on, and say why', () => {
    assert.equal(setOrderOff(''), null)
    assert.equal(setOrderOff('  '), null)
    assert.equal(setOrderOff('gore'), SET_ORDER_OFF)
  })
})
