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
const specify = (general, ...specifics) => ({ action: 'specify', inputs: [general].flat(), outputs: outputs(specifics) })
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

  test('an action whose lists may match fixed tags has a list it fires on and never changes', () => {
    for (const [action, config] of actions.filter(([, config]) => config.fixedTagsAsConditions)) {
      const readsInputs = !config.removeInputs && config.inputs.triggerIfPresent
      const readsOutputs = !config.addOutputs && config.outputs.triggerIfPresent
      assert.ok(readsInputs || readsOutputs, action)
    }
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

  test('is cached per tag sets object, so an options object given new tag sets gets their index', () => {
    const options = { tagSets: { enabled: true, sets: [BLOOD] } }
    const first = tagSetIndexFor(options)
    assert.equal(tagSetIndexFor({ ...options }), first)
    options.tagSets = { enabled: false, sets: [BLOOD] }
    assert.equal(tagSetIndexFor(options), null)
    options.tagSets = { enabled: true, sets: [BLOOD] }
    assert.notEqual(tagSetIndexFor(options), null)
    assert.notEqual(tagSetIndexFor(options), first)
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

  test('rating, warning and category tags never trigger a set and are never removed', () => {
    const tags = [{ name: 'Explicit', type: 'r' }, { name: 'Major Character Death', type: 'w' }, { name: 'F/F', type: 'c' }]
    assert.deepEqual(applyTagSets(tags, on([consolidate('Mature', 'Explicit', 'Major Character Death', 'F/F')])), tags)
  })

  test('a prime the work carries as a fixed tag is neither added again nor changed', () => {
    const tags = [{ name: 'Major Character Death', type: 'w' }, { name: 'Character Death', type: 'F' }]
    assert.deepEqual(applyTagSets(tags, on([consolidate('Major Character Death', 'Character Death')])), [
      { name: 'Major Character Death', type: 'w' },
    ])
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

  test('a rating, warning or category as the prime removes its synonyms, and stays as AO3 drew it', () => {
    const fixed = on([
      deduplicate('Major Character Death', 'Character Death'),
      deduplicate('Explicit', 'Smut'),
      deduplicate('F/F', 'Female/Female'),
    ])
    const tags = [
      { name: 'Explicit', type: 'r' },
      { name: 'Major Character Death', type: 'w' },
      { name: 'F/F', type: 'c' },
      { name: 'Character Death', type: 'F' },
      { name: 'Smut', type: 'F' },
      { name: 'Female/Female', type: 'F' },
      { name: 'Fluff', type: 'F' },
    ]
    const out = applyTagSets(tags, fixed)
    assert.deepEqual(out, [tags[0], tags[1], tags[2], tags[6]])
    assert.deepEqual(applyTagSets(out, fixed), out)
  })
})

describe('applyTagSets: specify', () => {
  const TREE = specify('Tree', 'Oak Tree', 'Maple Tree')

  test('with a specific tag on the work, the general tag is removed', () => {
    const tags = [{ name: 'Tree', type: 'F' }, { name: 'Fluff', type: 'F' }, { name: 'Oak Tree', type: 'F' }]
    assert.deepEqual(applyTagSets(tags, on([TREE])), [
      { name: 'Fluff', type: 'F' },
      { name: 'Oak Tree', type: 'F', originals: ['Tree', 'Oak Tree'] },
    ])
  })

  test('with several specific tags, each stands for the general tag', () => {
    const tags = [{ name: 'Maple Tree', type: 'F' }, { name: 'Tree', type: 'F' }, { name: 'Oak Tree', type: 'F' }]
    assert.deepEqual(applyTagSets(tags, on([TREE])), [
      { name: 'Maple Tree', type: 'F', originals: ['Maple Tree', 'Tree'] },
      { name: 'Oak Tree', type: 'F', originals: ['Tree', 'Oak Tree'] },
    ])
  })

  test('reads as a De-duplicate set for each specific tag', () => {
    const asDeduplicate = on([deduplicate('Oak Tree', 'Tree'), deduplicate('Maple Tree', 'Tree')])
    for (const tags of [
      [{ name: 'Tree', type: 'F' }, { name: 'Oak Tree', type: 'F' }],
      [{ name: 'Maple Tree', type: 'F' }, { name: 'Tree', type: 'F' }, { name: 'Oak Tree', type: 'F' }],
      [{ name: 'Tree', type: 'F' }, { name: 'Birch Tree', type: 'F' }],
    ])
      assert.deepEqual(applyTagSets(tags, on([TREE])), applyTagSets(tags, asDeduplicate))
  })

  test('a warning as a specific tag hides the general tag', () => {
    const tags = [{ name: 'Graphic Depictions Of Violence', type: 'w' }, { name: 'Violence', type: 'F' }, { name: 'Fluff', type: 'F' }]
    const VIOLENCE = specify('Violence', 'Graphic Depictions Of Violence', 'Gore')
    assert.deepEqual(applyTagSets(tags, on([VIOLENCE])), [tags[0], tags[2]])
  })

  test('without a specific tag, or without the general tag, nothing changes', () => {
    const general = [{ name: 'Tree', type: 'F' }, { name: 'Fluff', type: 'F' }]
    const specific = [{ name: 'Oak Tree', type: 'F' }]
    assert.deepEqual(applyTagSets(general, on([TREE])), general)
    assert.deepEqual(applyTagSets(specific, on([TREE])), specific)
  })

  describe('with several general tags', () => {
    const PLANTS = specify(['Tree', 'Plant'], 'Oak Tree', 'Maple Tree')

    test('a specific tag hides every general tag on the work', () => {
      const tags = [{ name: 'Tree', type: 'F' }, { name: 'Fluff', type: 'F' }, { name: 'Oak Tree', type: 'F' }, { name: 'Plant', type: 'F' }]
      assert.deepEqual(applyTagSets(tags, on([PLANTS])), [
        { name: 'Fluff', type: 'F' },
        { name: 'Oak Tree', type: 'F', originals: ['Tree', 'Oak Tree', 'Plant'] },
      ])
    })

    test('one general tag is enough: the others needn\'t be on the work', () => {
      const tags = [{ name: 'Plant', type: 'F' }, { name: 'Maple Tree', type: 'F' }]
      assert.deepEqual(applyTagSets(tags, on([PLANTS])), [{ name: 'Maple Tree', type: 'F', originals: ['Plant', 'Maple Tree'] }])
    })

    test('without a specific tag, every general tag stays', () => {
      const tags = [{ name: 'Tree', type: 'F' }, { name: 'Plant', type: 'F' }]
      assert.deepEqual(applyTagSets(tags, on([PLANTS])), tags)
    })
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

describe('applyTagSets: fixed tags as conditions', () => {
  const withFlag = (action, fixedTagsAsConditions) => ({ ...TAG_SET_ACTIONS, [action]: { ...TAG_SET_ACTIONS[action], fixedTagsAsConditions } })
  const indexWith = (actions, sets) => tagSetIndex({ enabled: true, sets }, actions)
  const EXPLICIT = { name: 'Explicit', type: 'r' }

  test('an action without the flag never fires on a fixed tag', () => {
    const tags = [{ name: 'Major Character Death', type: 'w' }, { name: 'Character Death', type: 'F' }]
    const index = indexWith(withFlag('deduplicate', false), [deduplicate('Major Character Death', 'Character Death')])
    assert.deepEqual(applyTagSets(tags, index), tags)
  })

  test('a list the action changes never fires on a fixed tag, whatever the flag', () => {
    const tags = [EXPLICIT, { name: 'Smut', type: 'F' }]
    const index = indexWith(withFlag('consolidate', true), [consolidate('Porn', 'Explicit')])
    assert.deepEqual(applyTagSets(tags, index), tags)
  })

  test('an input list the action only reads fires on a fixed tag, which the added tag names', () => {
    const index = indexWith(withFlag('transform', true), [transform(['Explicit', 'Hurt'], ['Whump'])])
    assert.deepEqual(applyTagSets([EXPLICIT, { name: 'Hurt', type: 'F' }, { name: 'Fluff', type: 'F' }], index), [
      EXPLICIT,
      { name: 'Hurt', type: 'F' },
      { name: 'Whump', type: 'F', addedFor: ['Explicit', 'Hurt'] },
      { name: 'Fluff', type: 'F' },
    ])
  })

  test('an untyped tag added for fixed tags alone is an additional tag', () => {
    const index = indexWith(withFlag('transform', true), [transform(['Explicit'], ['Smut'])])
    assert.deepEqual(applyTagSets([EXPLICIT, { name: 'Harry', type: 'C' }], index), [
      EXPLICIT,
      { name: 'Harry', type: 'C' },
      { name: 'Smut', type: 'F', addedFor: ['Explicit'] },
    ])
  })
})

describe('applyTagSets: across sets', () => {
  test('a tag an earlier set adds fires a later set, which names the work\'s own tag as the original', () => {
    const index = on([consolidate('Blood', 'Gore'), deconstruct('Blood', 'Red', 'Wet')])
    assert.deepEqual(applyTagSets([{ name: 'Gore', type: 'F' }, { name: 'Fluff', type: 'F' }], index), [
      { name: 'Red', type: 'F', originals: ['Gore'] },
      { name: 'Wet', type: 'F', originals: ['Gore'] },
      { name: 'Fluff', type: 'F' },
    ])
  })

  test('a tag a later set adds never fires an earlier set', () => {
    const index = on([deconstruct('Blood', 'Red', 'Wet'), consolidate('Blood', 'Gore')])
    assert.deepEqual(applyTagSets([{ name: 'Gore', type: 'F' }], index), [{ name: 'Blood', type: 'F', originals: ['Gore'] }])
  })

  test('a tag passes through several sets in order, gathering every original', () => {
    const index = on([consolidate('Gore', 'Guts'), consolidate('Blood', 'Gore')])
    assert.deepEqual(applyTagSets([{ name: 'Gore', type: 'F' }, { name: 'Guts', type: 'F' }], index), [
      { name: 'Blood', type: 'F', originals: ['Gore', 'Guts'] },
    ])
  })

  test('a tag a set removes and a later set adds back returns to its own place', () => {
    const index = on([consolidate('Blood', 'Gore'), consolidate('Gore', 'Guts')])
    assert.deepEqual(applyTagSets([{ name: 'Gore', type: 'F' }, { name: 'Guts', type: 'F' }], index), [
      { name: 'Gore', type: 'F', originals: ['Gore', 'Guts'] },
      { name: 'Blood', type: 'F', originals: ['Gore'] },
    ])
  })

  test('a tag added for another, then replaced, is still added for it', () => {
    const index = on([transform(['Fluff'], ['Soft']), consolidate('Gentle', 'Soft')])
    assert.deepEqual(applyTagSets([{ name: 'Fluff', type: 'F' }], index), [
      { name: 'Fluff', type: 'F' },
      { name: 'Gentle', type: 'F', addedFor: ['Fluff'] },
    ])
  })

  test('a tag added for one a set added names that tag', () => {
    const index = on([consolidate('Blood', 'Gore'), transform(['Blood'], ['Crimson'])])
    assert.deepEqual(applyTagSets([{ name: 'Gore', type: 'F' }], index), [
      { name: 'Blood', type: 'F', originals: ['Gore'] },
      { name: 'Crimson', type: 'F', addedFor: ['Blood'] },
    ])
  })

  test('a tag that comes back to its own name has nothing to say', () => {
    const index = on([consolidate('Blood', 'Gore'), consolidate('Gore', 'Blood')])
    const out = applyTagSets([{ name: 'Gore', type: 'F' }], index)
    assert.deepEqual(out, [{ name: 'Gore', type: 'F', originals: ['Gore'] }])
    assert.equal(tagSetHover(out[0]), null)
  })

  test('an output of two sets appears once, where the first set put it, with both sets\' hover data', () => {
    const index = on([consolidate('Blood', 'Gore'), transform(['Red'], ['Blood'])])
    const tags = [{ name: 'Red', type: 'F' }, { name: 'Fluff', type: 'F' }, { name: 'Gore', type: 'F' }]
    assert.deepEqual(applyTagSets(tags, index), [
      { name: 'Red', type: 'F' },
      { name: 'Fluff', type: 'F' },
      { name: 'Blood', type: 'F', originals: ['Gore'], addedFor: ['Red'] },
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

  test('running again over a result that went through several sets changes nothing', () => {
    const index = on([
      transform(['Fluff'], ['Soft']),
      consolidate('Gentle', 'Soft'),
      consolidate('Blood', 'Gore'),
      deconstruct('Blood', 'Red', 'Wet'),
      transform(['Red'], [{ name: 'Crimson', type: 'C' }]),
    ])
    const once = applyTagSets([{ name: 'Fluff', type: 'F' }, { name: 'Gore', type: 'F' }, { name: 'Angst', type: 'F' }], index)
    assert.deepEqual(names(once), ['Crimson', 'Fluff', 'Gentle', 'Red', 'Wet', 'Angst'])
    assert.deepEqual(applyTagSets(once, index), once)
  })

  test('a tag a later set replaces is left out of "Added for"', () => {
    const index = on([transform(['Gore', 'Fluff'], ['Crimson']), consolidate('Blood', 'Gore')])
    assert.deepEqual(applyTagSets([{ name: 'Fluff', type: 'F' }, { name: 'Gore', type: 'F' }], index), [
      { name: 'Fluff', type: 'F' },
      { name: 'Crimson', type: 'F', addedFor: ['Fluff'] },
      { name: 'Blood', type: 'F', originals: ['Gore'] },
    ])
  })

  test('a tag an earlier set removed still fires a later set, which says nothing of it', () => {
    const index = on([consolidate('Blood', 'Gore'), transform(['Gore', 'Fluff'], ['Crimson'])])
    assert.deepEqual(applyTagSets([{ name: 'Fluff', type: 'F' }, { name: 'Gore', type: 'F' }], index), [
      { name: 'Fluff', type: 'F' },
      { name: 'Crimson', type: 'F', addedFor: ['Fluff'] },
      { name: 'Blood', type: 'F', originals: ['Gore'] },
    ])
  })

  test('outputs placed after the same tag by several sets keep the sets\' order', () => {
    const index = on([consolidate('Blood', 'Gore'), transform(['Gore'], ['Crimson']), deconstruct('Gore', 'Red', 'Wet')])
    assert.deepEqual(names(applyTagSets([{ name: 'Gore', type: 'F' }, { name: 'Fluff', type: 'F' }], index)), ['Blood', 'Crimson', 'Red', 'Wet', 'Fluff'])
  })

  test('a prime an earlier set keeps can go on to be replaced, with everything it stood for', () => {
    const tags = [{ name: 'Blood', type: 'F' }, { name: 'Gore', type: 'F' }]
    assert.deepEqual(applyTagSets(tags, on([deduplicate('Blood', 'Gore'), consolidate('X', 'Blood')])), [
      { name: 'X', type: 'F', originals: ['Blood', 'Gore'] },
    ])
    assert.deepEqual(applyTagSets(tags, on([consolidate('X', 'Blood'), deduplicate('Blood', 'Gore')])), [
      { name: 'X', type: 'F', originals: ['Blood'] },
      { name: 'Gore', type: 'F' },
    ])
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
