import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import {
  applyTagSets,
  TAG_SET_ACTIONS,
  tagSetHover,
  tagSetIndex,
  tagSetIndexFor,
} from '../../src/common/tagSets.ts'

const on = sets => tagSetIndex({ enabled: true, sets })
const names = tags => tags.map(tag => tag.name)
const outputs = list => list.map(o => typeof o === 'string' ? { name: o } : o)

const consolidate = (prime, ...synonyms) => ({ action: 'consolidate', inputs: synonyms, outputs: [{ name: prime }] })
const deduplicate = (prime, ...synonyms) => ({ action: 'deduplicate', inputs: synonyms, outputs: [{ name: prime }] })
const deconstruct = (tag, ...parts) => ({ action: 'deconstruct', inputs: [tag], outputs: outputs(parts) })
const combine = (inputs, results) => ({ action: 'combine', inputs, outputs: outputs(results) })
const transform = (inputs, added) => ({ action: 'transform', inputs, outputs: outputs(added) })

const BLOOD = consolidate('Blood', 'Blood & Violence', 'Gore')
const VIOLENCE = consolidate('Violence', 'Blood & Violence')

describe('TAG_SET_ACTIONS', () => {
  const actions = Object.entries(TAG_SET_ACTIONS)

  test('every action has a list that decides whether it fires', () => {
    for (const [action, config] of actions)
      assert.ok(config.inputs.triggerIfPresent || config.outputs.triggerIfPresent, action)
  })

  test('only output lists allow tags of their own type', () => {
    for (const [action, config] of actions)
      assert.equal(config.inputs.allowTagTypeMixing, undefined, action)
  })

  test('an action that adds nothing removes something', () => {
    for (const [action, config] of actions)
      assert.ok(config.addOutputs || config.removeInputs, action)
  })

  test('every list is named for the dialog and its messages', () => {
    for (const [action, config] of actions) {
      for (const list of [config.inputs, config.outputs])
        assert.ok(list.displayName && list.itemName, action)
    }
  })
})

describe('tagSetIndex', () => {
  test('is null when the setting is off or holds nothing usable', () => {
    assert.equal(tagSetIndex({ enabled: false, sets: [BLOOD] }), null)
    assert.equal(tagSetIndex(undefined), null)
    assert.equal(on([]), null)
    assert.equal(on([consolidate(' ', 'x')]), null)
    assert.equal(on([consolidate('x')]), null)
    assert.equal(on([{ action: 'unknown', inputs: ['a'], outputs: [{ name: 'b' }] }]), null)
    assert.equal(on([{ action: 'toString', inputs: ['a'], outputs: [{ name: 'b' }] }]), null)
  })

  test('is cached per options object', () => {
    const options = { tagSets: { enabled: true, sets: [BLOOD] } }
    assert.equal(tagSetIndexFor(options), tagSetIndexFor(options))
    assert.notEqual(tagSetIndexFor(options), tagSetIndexFor({ ...options }))
  })
})

describe('applyTagSets: consolidate', () => {
  test('leaves tags alone without an index', () => {
    const tags = [{ name: 'Gore', type: 'F' }]
    assert.deepEqual(applyTagSets(tags, null), tags)
  })

  test('a prime on the work keeps its place and type, and absorbs its synonyms', () => {
    const tags = [
      { name: 'Gore', type: 'F' },
      { name: 'Fluff', type: 'F' },
      { name: 'Blood', type: 'C', href: '/tags/Blood/works' },
      { name: 'Blood & Violence', type: 'F' },
    ]
    const out = applyTagSets(tags, on([BLOOD]))
    assert.deepEqual(names(out), ['Fluff', 'Blood'])
    assert.deepEqual(out[1], { name: 'Blood', type: 'C', href: '/tags/Blood/works', originals: ['Gore', 'Blood', 'Blood & Violence'] })
  })

  test('a prime on the work with none of its synonyms is left as it is', () => {
    const tags = [{ name: 'Blood', type: 'F' }]
    assert.deepEqual(applyTagSets(tags, on([BLOOD])), tags)
  })

  test('two synonyms of one absent prime become one prime, in the first synonym\'s place and type', () => {
    const tags = [
      { name: 'Fluff', type: 'F' },
      { name: 'Gore', type: 'C' },
      { name: 'Blood & Violence', type: 'F' },
    ]
    assert.deepEqual(applyTagSets(tags, on([BLOOD])), [
      { name: 'Fluff', type: 'F' },
      { name: 'Blood', type: 'C', originals: ['Gore', 'Blood & Violence'] },
    ])
  })

  test('a split tag becomes each of its primes, in set order', () => {
    assert.deepEqual(applyTagSets([{ name: 'Blood & Violence', type: 'F' }], on([BLOOD, VIOLENCE])), [
      { name: 'Blood', type: 'F', originals: ['Blood & Violence'] },
      { name: 'Violence', type: 'F', originals: ['Blood & Violence'] },
    ])
  })

  test('a split tag whose prime is on the work inserts only the other prime', () => {
    const tags = [{ name: 'Blood & Violence', type: 'F' }, { name: 'Blood', type: 'F' }]
    const out = applyTagSets(tags, on([BLOOD, VIOLENCE]))
    assert.deepEqual(names(out), ['Violence', 'Blood'])
    assert.deepEqual(out[1].originals, ['Blood & Violence', 'Blood'])
  })

  test('names match trimmed and ignoring case; the prime takes the set\'s spelling', () => {
    const out = applyTagSets([{ name: '  gore ', type: 'F' }], on([consolidate(' Blood', ' GORE')]))
    assert.deepEqual(out, [{ name: 'Blood', type: 'F', originals: ['  gore '] }])
  })

  test('a prime listed twice on a work is shown once, in its first place', () => {
    const tags = [{ name: 'Blood', type: 'C' }, { name: 'Blood', type: 'F' }, { name: 'Gore', type: 'F' }]
    const out = applyTagSets(tags, on([BLOOD]))
    assert.deepEqual(names(out), ['Blood'])
    assert.equal(out[0].type, 'C')
  })

  test('a tag without a type gives its prime none', () => {
    assert.deepEqual(applyTagSets([{ name: 'Gore' }], on([BLOOD])), [{ name: 'Blood', originals: ['Gore'] }])
  })

  test('two sets with one prime read as one set of both', () => {
    const index = on([consolidate('Blood', 'Gore'), consolidate('blood', 'Guts')])
    assert.deepEqual(applyTagSets([{ name: 'Guts', type: 'F' }, { name: 'Gore', type: 'F' }], index), [
      { name: 'Blood', type: 'F', originals: ['Guts', 'Gore'] },
    ])
  })

  test('rating and category tags never trigger a set and are never removed', () => {
    const tags = [{ name: 'Explicit', type: 'r' }, { name: 'F/F', type: 'c' }]
    assert.deepEqual(applyTagSets(tags, on([consolidate('Mature', 'Explicit', 'F/F')])), tags)
  })
})

describe('applyTagSets: deduplicate', () => {
  const index = on([deduplicate('Blood', 'Gore', 'Guts')])

  test('with the prime on the work, its synonyms are removed', () => {
    const tags = [{ name: 'Gore', type: 'F' }, { name: 'Fluff', type: 'F' }, { name: 'Blood', type: 'F' }]
    assert.deepEqual(applyTagSets(tags, index), [
      { name: 'Fluff', type: 'F' },
      { name: 'Blood', type: 'F', originals: ['Gore', 'Blood'] },
    ])
  })

  test('without the prime, nothing changes', () => {
    const tags = [{ name: 'Gore', type: 'F' }, { name: 'Guts', type: 'F' }]
    assert.deepEqual(applyTagSets(tags, index), tags)
  })
})

describe('applyTagSets: deconstruct', () => {
  test('the tag is replaced by its components, in its place, with its type', () => {
    const tags = [{ name: 'Fluff', type: 'F' }, { name: 'Hurt/Comfort', type: 'F' }, { name: 'Angst', type: 'F' }]
    assert.deepEqual(applyTagSets(tags, on([deconstruct('Hurt/Comfort', 'Hurt', 'Comfort')])), [
      { name: 'Fluff', type: 'F' },
      { name: 'Hurt', type: 'F', originals: ['Hurt/Comfort'] },
      { name: 'Comfort', type: 'F', originals: ['Hurt/Comfort'] },
      { name: 'Angst', type: 'F' },
    ])
  })

  test('a component already on the work keeps its own place', () => {
    const tags = [{ name: 'Hurt/Comfort', type: 'F' }, { name: 'Comfort', type: 'F' }]
    assert.deepEqual(applyTagSets(tags, on([deconstruct('Hurt/Comfort', 'Hurt', 'Comfort')])), [
      { name: 'Hurt', type: 'F', originals: ['Hurt/Comfort'] },
      { name: 'Comfort', type: 'F', originals: ['Hurt/Comfort', 'Comfort'] },
    ])
  })

  const SHIP = deconstruct('Harry/Draco', { name: 'Harry', type: 'C' }, { name: 'Draco', type: 'C' })

  test('components of their own type start that type\'s group when the work has none', () => {
    const tags = [{ name: 'HP', type: 'f' }, { name: 'Harry/Draco', type: 'R' }, { name: 'Fluff', type: 'F' }]
    assert.deepEqual(applyTagSets(tags, on([SHIP])), [
      { name: 'HP', type: 'f' },
      { name: 'Harry', type: 'C', originals: ['Harry/Draco'] },
      { name: 'Draco', type: 'C', originals: ['Harry/Draco'] },
      { name: 'Fluff', type: 'F' },
    ])
  })

  test('components of their own type go after the last tag of that type', () => {
    const tags = [
      { name: 'Harry/Draco', type: 'R' },
      { name: 'Ron', type: 'C' },
      { name: 'Hermione', type: 'C' },
      { name: 'Fluff', type: 'F' },
    ]
    assert.deepEqual(names(applyTagSets(tags, on([SHIP]))), ['Ron', 'Hermione', 'Harry', 'Draco', 'Fluff'])
  })

  test('a group that comes last in AO3\'s order is started at the end', () => {
    const tags = [{ name: 'Harry/Draco', type: 'R' }, { name: 'Ron', type: 'C' }]
    const out = applyTagSets(tags, on([deconstruct('Harry/Draco', { name: 'Enemies', type: 'F' })]))
    assert.deepEqual(names(out), ['Ron', 'Enemies'])
  })
})

describe('applyTagSets: combine', () => {
  const index = on([combine(['Hurt', 'Comfort'], ['Hurt/Comfort'])])

  test('all inputs on the work are replaced by the outputs, in the first input\'s place', () => {
    const tags = [{ name: 'Comfort', type: 'F' }, { name: 'Fluff', type: 'F' }, { name: 'Hurt', type: 'F' }]
    assert.deepEqual(applyTagSets(tags, index), [
      { name: 'Hurt/Comfort', type: 'F', originals: ['Comfort', 'Hurt'] },
      { name: 'Fluff', type: 'F' },
    ])
  })

  test('some of the inputs change nothing', () => {
    const tags = [{ name: 'Hurt', type: 'F' }]
    assert.deepEqual(applyTagSets(tags, index), tags)
  })

  test('several outputs keep the set\'s order', () => {
    const out = applyTagSets([{ name: 'Harry', type: 'C' }, { name: 'Draco', type: 'C' }], on([combine(['Harry', 'Draco'], ['Drarry', 'Rivals'])]))
    assert.deepEqual(names(out), ['Drarry', 'Rivals'])
  })
})

describe('applyTagSets: transform', () => {
  const index = on([transform(['Hurt', 'Comfort'], ['Hurt/Comfort'])])

  test('all inputs on the work add the outputs after the first input, and stay', () => {
    const tags = [{ name: 'Hurt', type: 'F' }, { name: 'Fluff', type: 'F' }, { name: 'Comfort', type: 'F' }]
    assert.deepEqual(applyTagSets(tags, index), [
      { name: 'Hurt', type: 'F' },
      { name: 'Hurt/Comfort', type: 'F', addedFor: ['Hurt', 'Comfort'] },
      { name: 'Fluff', type: 'F' },
      { name: 'Comfort', type: 'F' },
    ])
  })

  test('an output already on the work is not added again', () => {
    const tags = [{ name: 'Hurt/Comfort', type: 'F' }, { name: 'Hurt', type: 'F' }, { name: 'Comfort', type: 'F' }]
    assert.deepEqual(applyTagSets(tags, index), [
      { name: 'Hurt/Comfort', type: 'F', addedFor: ['Hurt', 'Comfort'] },
      { name: 'Hurt', type: 'F' },
      { name: 'Comfort', type: 'F' },
    ])
  })
})

describe('applyTagSets: across sets', () => {
  test('applies every set in one pass: an added tag never triggers another set', () => {
    const index = on([consolidate('Blood', 'Gore'), deconstruct('Blood', 'Red', 'Wet')])
    assert.deepEqual(names(applyTagSets([{ name: 'Gore', type: 'F' }], index)), ['Blood'])
  })

  test('a tag one set removes and another adds stays in its own place', () => {
    const index = on([consolidate('Blood', 'Gore'), consolidate('Gore', 'Guts')])
    const out = applyTagSets([{ name: 'Gore', type: 'F' }, { name: 'Guts', type: 'F' }], index)
    assert.deepEqual(out, [
      { name: 'Gore', type: 'F', originals: ['Gore', 'Guts'] },
      { name: 'Blood', type: 'F', originals: ['Gore'] },
    ])
  })

  test('an output of two sets appears once, in the earliest place, with both sets\' hover data', () => {
    const index = on([consolidate('Blood', 'Gore'), transform(['Red'], ['Blood'])])
    const tags = [{ name: 'Red', type: 'F' }, { name: 'Fluff', type: 'F' }, { name: 'Gore', type: 'F' }]
    assert.deepEqual(applyTagSets(tags, index), [
      { name: 'Red', type: 'F' },
      { name: 'Blood', type: 'F', originals: ['Gore'], addedFor: ['Red'] },
      { name: 'Fluff', type: 'F' },
    ])
  })

  test('a tag an earlier pass added passes through and triggers nothing', () => {
    const tags = [{ name: 'Gore', type: 'F', originals: ['Guts'] }, { name: 'Red', type: 'F', addedFor: ['Wet'] }]
    assert.deepEqual(applyTagSets(tags, on([BLOOD, transform(['Red'], ['Crimson'])])), tags)
  })

  test('running again over the result changes nothing', () => {
    const index = on([
      BLOOD,
      VIOLENCE,
      deduplicate('Angst', 'Sad'),
      deconstruct('Harry/Draco', { name: 'Harry', type: 'C' }, 'Draco'),
      combine(['Hurt', 'Comfort'], ['Hurt/Comfort']),
      transform(['Fluff', 'Humor'], ['Crack']),
    ])
    const tags = [
      { name: 'HP', type: 'f' },
      { name: 'Harry/Draco', type: 'R' },
      { name: 'Blood & Violence', type: 'F' },
      { name: 'Fluff', type: 'F' },
      { name: 'Sad', type: 'F' },
      { name: 'Gore', type: 'F' },
      { name: 'Comfort', type: 'F' },
      { name: 'Angst', type: 'F' },
      { name: 'Humor', type: 'F' },
      { name: 'Hurt', type: 'F' },
    ]
    const once = applyTagSets(tags, index)
    assert.deepEqual(applyTagSets(once, index), once)
  })

  test('a list that fires only when none of its tags are present', () => {
    const actions = {
      ...TAG_SET_ACTIONS,
      transform: { ...TAG_SET_ACTIONS.transform, outputs: { ...TAG_SET_ACTIONS.transform.outputs, triggerIfPresent: 'none' } },
    }
    const index = tagSetIndex({ enabled: true, sets: [transform(['Fluff'], ['Light'])] }, actions)
    assert.deepEqual(names(applyTagSets([{ name: 'Fluff', type: 'F' }], index)), ['Fluff', 'Light'])
    assert.deepEqual(names(applyTagSets([{ name: 'Fluff', type: 'F' }, { name: 'Light', type: 'F' }], index)), ['Fluff', 'Light'])
  })

  test('a set fired by no input on the work adds its outputs at the end', () => {
    const actions = {
      ...TAG_SET_ACTIONS,
      transform: { ...TAG_SET_ACTIONS.transform, inputs: { ...TAG_SET_ACTIONS.transform.inputs, triggerIfPresent: 'none' } },
    }
    const index = tagSetIndex({ enabled: true, sets: [transform(['Angst'], ['Light'])] }, actions)
    const once = applyTagSets([{ name: 'Fluff', type: 'F' }], index)
    assert.deepEqual(once, [
      { name: 'Fluff', type: 'F' },
      { name: 'Light', addedFor: [] },
    ])
    assert.deepEqual(applyTagSets(once, index), once)
  })

  test('a list that fires on none of its tags reads a tag an earlier pass kept as present', () => {
    const actions = {
      ...TAG_SET_ACTIONS,
      transform: { ...TAG_SET_ACTIONS.transform, inputs: { ...TAG_SET_ACTIONS.transform.inputs, triggerIfPresent: 'none' } },
    }
    const index = tagSetIndex({ enabled: true, sets: [transform(['Angst'], ['Light']), consolidate('Angst', 'Sad')] }, actions)
    const once = applyTagSets([{ name: 'Angst', type: 'F' }, { name: 'Sad', type: 'F' }, { name: 'Fluff', type: 'F' }], index)
    assert.deepEqual(names(once), ['Angst', 'Fluff'])
    assert.deepEqual(applyTagSets(once, index), once)
  })

  test('two sets sharing an input: "Added for" names only tags still on the work', () => {
    const index = on([consolidate('Blood', 'Gore'), transform(['Gore', 'Fluff'], ['Crimson'])])
    assert.deepEqual(applyTagSets([{ name: 'Fluff', type: 'F' }, { name: 'Gore', type: 'F' }], index), [
      { name: 'Fluff', type: 'F' },
      { name: 'Crimson', type: 'F', addedFor: ['Fluff'] },
      { name: 'Blood', type: 'F', originals: ['Gore'] },
    ])
  })

  test('a tag one set keeps on the work stays when another set removes it', () => {
    const index = on([consolidate('X', 'Blood'), deduplicate('Blood', 'Gore')])
    assert.deepEqual(applyTagSets([{ name: 'Blood', type: 'F' }, { name: 'Gore', type: 'F' }], index), [
      { name: 'Blood', type: 'F', originals: ['Blood', 'Gore'] },
      { name: 'X', type: 'F', originals: ['Blood'] },
    ])
  })

  test('a prime that is another set\'s synonym stays only while its own set fires', () => {
    const index = on([BLOOD, consolidate('Gore', 'Guts'), consolidate('Viscera', 'Blood')])
    assert.deepEqual(applyTagSets([{ name: 'Gore', type: 'F' }, { name: 'Blood', type: 'F' }], index), [
      { name: 'Blood', type: 'F', originals: ['Gore', 'Blood'] },
      { name: 'Viscera', type: 'F', originals: ['Blood'] },
    ])
    assert.deepEqual(names(applyTagSets([{ name: 'Blood', type: 'F' }], index)), ['Viscera'])
  })

  test('an output two sets add with different types takes the earliest set\'s place and type', () => {
    const index = on([consolidate('Blood', 'Gore'), transform(['Red'], [{ name: 'Blood', type: 'C' }])])
    const tags = [{ name: 'Gore', type: 'F' }, { name: 'Ron', type: 'C' }, { name: 'Red', type: 'F' }]
    assert.deepEqual(applyTagSets(tags, index), [
      { name: 'Blood', type: 'F', originals: ['Gore'], addedFor: ['Red'] },
      { name: 'Ron', type: 'C' },
      { name: 'Red', type: 'F' },
    ])
  })

  test('a synced type the action doesn\'t allow, or a fixed type, is ignored', () => {
    const index = on([
      { action: 'consolidate', inputs: ['Gore'], outputs: [{ name: 'Blood', type: 'C' }] },
      combine(['Hurt', 'Comfort'], [{ name: 'H/C', type: 'r' }]),
    ])
    const tags = [{ name: 'Gore', type: 'F' }, { name: 'Ron', type: 'C' }, { name: 'Hurt', type: 'F' }, { name: 'Comfort', type: 'F' }]
    assert.deepEqual(applyTagSets(tags, index), [
      { name: 'Blood', type: 'F', originals: ['Gore'] },
      { name: 'Ron', type: 'C' },
      { name: 'H/C', type: 'F', originals: ['Hurt', 'Comfort'] },
    ])
  })
})

describe('tagSetHover', () => {
  test('names the tags an added tag replaced, itself included', () => {
    assert.equal(tagSetHover({ name: 'Blood', originals: ['Gore', 'Blood'] }), 'Original tag(s): Gore, Blood')
    assert.equal(tagSetHover({ name: 'Blood', originals: ['Gore'] }), 'Original tag(s): Gore')
  })

  test('names the tags that added it and stay on the work', () => {
    assert.equal(tagSetHover({ name: 'Blood', originals: ['Gore'], addedFor: ['Red'] }), 'Original tag(s): Gore\nAdded for: Red')
    assert.equal(tagSetHover({ name: 'Blood', addedFor: ['Red', 'Wet'] }), 'Added for: Red, Wet')
  })

  test('says nothing when the tag replaced only itself, or nothing', () => {
    assert.equal(tagSetHover({ name: 'Blood', originals: ['blood'] }), null)
    assert.equal(tagSetHover({ name: 'Blood' }), null)
  })
})
