import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import { createKeyedStore } from '../../src/common/keyedStore.ts'
import { memoryArea, recorded } from './memoryArea.mjs'

/**
 * A store of `prefix` over `seed`, with the storage it is kept in and every
 * call made to it. `legacyMap` is the storage key of the map it replaces.
 */
function open(seed = {}, prefix = 'list.', legacyMap) {
  const stored = { ...seed }
  const { area, calls } = recorded(memoryArea(stored))
  return { store: createKeyedStore(prefix, () => area, legacyMap), stored, calls }
}

/** A store of `list.` over `seed` that replaces the map stored under `cache.old`. */
const replacing = seed => open(seed, 'list.', 'cache.old')

/**
 * An area over `stored` whose first call of `method` waits until the test
 * opens it, having said it `arrived`: for what happens to storage between two
 * calls a store makes.
 */
function gated(stored, method) {
  const area = memoryArea(stored)
  const call = area[method]
  let open
  let reached
  const arrived = new Promise(resolve => (reached = resolve))
  const gate = new Promise(resolve => (open = resolve))
  let waiting = true
  area[method] = async (argument) => {
    if (waiting) {
      waiting = false
      reached()
      await gate
    }
    return call(argument)
  }
  return { area, open, arrived }
}

/** The calls that changed storage. */
const writes = calls => calls.filter(([method]) => method === 'set' || method === 'remove')

describe('a keyed store reads', () => {
  test('one entry by its id, from its own key alone', async () => {
    const { store, calls } = open({ 'list.a': { n: 1 }, 'list.b': { n: 2 } })
    assert.deepEqual(await store.read('a'), { n: 1 })
    assert.equal(await store.read('never'), undefined)
    assert.deepEqual(calls, [['get', ['list.a']], ['get', ['list.never']]])
  })

  test('several entries by their ids, leaving out those not stored', async () => {
    const { store, calls } = open({ 'list.a': 1, 'list.b': 2, 'list.c': 3 })
    assert.deepEqual(await store.readMany(['a', 'c', 'never']), { a: 1, c: 3 })
    assert.deepEqual(calls, [['get', ['list.a', 'list.c', 'list.never']]])
  })

  test('no entries without asking storage for anything', async () => {
    const { store, calls } = open({ 'list.a': 1 })
    assert.deepEqual(await store.readMany([]), {})
    assert.deepEqual(calls, [])
  })

  test('its ids from the stored key names, and every entry from those', async () => {
    const { store, calls } = open({ 'list.a': 1, 'option.x': true, 'list.b': 2 })
    assert.deepEqual(await store.ids(), ['a', 'b'])
    assert.deepEqual(await store.readAll(), { a: 1, b: 2 })
    assert.deepEqual(calls, [['getKeys'], ['getKeys'], ['get', ['list.a', 'list.b']]])
  })

  test('nothing from an empty store, without a read', async () => {
    const { store, calls } = open({ 'option.x': true })
    assert.deepEqual(await store.readAll(), {})
    assert.deepEqual(calls, [['getKeys']])
  })
})

describe('a keyed store keeps each id under its own key', () => {
  test('an id follows the prefix as it is, dots, slashes and query strings included', async () => {
    const id = 'works-filter:/tags/A.B/works?work_search[query]=x.y&page=2'
    const { store, stored } = open()
    assert.equal(store.key(id), `list.${id}`)
    await store.update(id, () => ({ n: 1 }))
    assert.deepEqual(stored, { [`list.${id}`]: { n: 1 } })
    assert.deepEqual(await store.ids(), [id])
    assert.deepEqual(await store.read(id), { n: 1 })
  })

  test('a prefix that another begins with reads none of the other\'s entries', async () => {
    const seed = { 'list.a': 'a list', 'listMisses.a': 'its misses', 'listRefresh.a': 'a claim', 'listMisses.list.b': 'more misses' }
    const lists = open(seed, 'list.').store
    const misses = open(seed, 'listMisses.').store
    assert.deepEqual(await lists.readAll(), { a: 'a list' })
    assert.deepEqual(await misses.readAll(), { 'a': 'its misses', 'list.b': 'more misses' })
  })

  test('a key that holds the prefix further along is not one of its ids', async () => {
    const seed = { 'list.a': 1, 'listMisses.list.b': 2, 'listMisses.tag-works:playlist.fm': 3 }
    assert.deepEqual(await open(seed, 'list.').store.ids(), ['a'])
    assert.deepEqual(await open(seed, 'st.').store.ids(), [])
  })

  test('a key that holds nothing is no entry', async () => {
    const { store } = open({ 'list.a': null, 'list.b': 0, 'list.c': '' })
    assert.equal(await store.read('a'), undefined)
    assert.deepEqual(await store.readAll(), { b: 0, c: '' })
  })
})

describe('a keyed store given the map it replaces', () => {
  test('lists the ids the map holds with those of its keys, reading the map only while it is stored', async () => {
    const before = replacing({ 'list.a': 1, 'cache.old': { b: 2, a: 9, none: null }, 'option.x': true })
    assert.deepEqual(await before.store.ids(), ['a', 'b'])
    assert.deepEqual(before.calls, [['getKeys'], ['get', ['cache.old']], ['getKeys']])

    const after = replacing({ 'list.a': 1, 'option.x': true })
    assert.deepEqual(await after.store.ids(), ['a'])
    assert.deepEqual(after.calls, [['getKeys']])
  })

  test('a key whose name only begins with the map\'s is not the map', async () => {
    const { store, calls } = replacing({ 'list.a': 1, 'cache.older': { b: 2 } })
    assert.deepEqual(await store.ids(), ['a'])
    assert.deepEqual(calls, [['getKeys']])
  })

  test('reads an entry from its own key, and from the map where no key holds it, in one read', async () => {
    const { store, calls } = replacing({ 'list.a': { n: 1 }, 'cache.old': { a: { n: 9 }, b: { n: 2 } } })
    assert.deepEqual(await store.readMany(['a', 'b', 'never']), { a: { n: 1 }, b: { n: 2 } })
    assert.deepEqual(await store.read('b'), { n: 2 })
    assert.deepEqual(calls, [['get', ['list.a', 'list.b', 'list.never', 'cache.old']], ['get', ['list.b', 'cache.old']]])
  })

  test('reads every entry, the map\'s among them, in one read of them', async () => {
    const { store, calls } = replacing({ 'list.a': 1, 'cache.old': { a: 9, b: 2 } })
    assert.deepEqual(await store.readAll(), { a: 1, b: 2 })
    assert.deepEqual(calls.slice(3), [['get', ['list.a', 'list.b', 'cache.old']]])
  })

  test('a key that holds nothing does not hide the entry the map holds, and an entry of nothing in the map is none', async () => {
    const { store } = replacing({ 'list.a': null, 'cache.old': { a: { n: 9 }, b: null } })
    assert.deepEqual(await store.read('a'), { n: 9 })
    assert.equal(await store.read('b'), undefined)
    assert.deepEqual(await store.readAll(), { a: { n: 9 } })
  })

  test('an id the map does not hold is not read from what every object has', async () => {
    const { store } = replacing({ 'cache.old': { a: 1 } })
    assert.equal(await store.read('constructor'), undefined)
    assert.equal(await store.read('toString'), undefined)
  })

  test('a value under the map\'s key that is no map holds no entries', async () => {
    for (const value of ['broken', 7, ['a'], null]) {
      const { store } = replacing({ 'list.a': 1, 'cache.old': value })
      assert.deepEqual(await store.ids(), ['a'], JSON.stringify(value))
      assert.deepEqual(await store.readMany(['a', '0']), { a: 1 }, JSON.stringify(value))
    }
  })

  test('an update builds on an entry only the map holds, and writes it under its key', async () => {
    const { store, stored, calls } = replacing({ 'cache.old': { a: { n: 1, kept: true } } })
    const result = await store.update('a', current => ({ ...current, n: current.n + 1 }))
    assert.deepEqual(result, { before: { n: 1, kept: true }, after: { n: 2, kept: true } })
    assert.deepEqual(stored, { 'cache.old': { a: { n: 1, kept: true } }, 'list.a': { n: 2, kept: true } })
    assert.deepEqual(writes(calls), [['set', { 'list.a': { n: 2, kept: true } }]])
  })

  test('a rewrite plans over the map\'s entries too, and sets under keys what the plan changed', async () => {
    const { store, stored, calls } = replacing({ 'list.a': { n: 1 }, 'cache.old': { b: { n: 2 }, c: { n: 3 } } })
    await store.rewrite(({ b, ...rest }) => ({ ...rest, b: { ...b, n: 20 } }))
    assert.deepEqual(writes(calls), [['set', { 'list.b': { n: 20 } }]])
    assert.deepEqual(await store.readAll(), { a: { n: 1 }, b: { n: 20 }, c: { n: 3 } })
    assert.deepEqual(stored['cache.old'], { b: { n: 2 }, c: { n: 3 } })
  })

  test('a rewrite takes what its plan drops or moves away out of the map, in the write that sets the keys', async () => {
    const { store, stored, calls } = replacing({ 'list.k': { n: 0 }, 'cache.old': { a: { n: 1 }, b: { n: 2 }, c: { n: 3 } } })
    await store.rewrite(({ a, b, ...rest }) => ({ ...rest, moved: a }))
    assert.deepEqual(writes(calls), [['set', { 'list.moved': { n: 1 }, 'cache.old': { c: { n: 3 } } }], ['remove', ['list.a', 'list.b']]])
    assert.deepEqual(await store.readAll(), { k: { n: 0 }, moved: { n: 1 }, c: { n: 3 } })
    assert.deepEqual(stored, { 'list.k': { n: 0 }, 'list.moved': { n: 1 }, 'cache.old': { c: { n: 3 } } })
  })

  test('a rewrite that drops an entry its key and the map both hold takes it from the map, then removes the key', async () => {
    const { store, stored, calls } = replacing({ 'list.a': { n: 2 }, 'cache.old': { a: { n: 1 }, b: { n: 5 } } })
    await store.rewrite(({ b }) => ({ b }))
    assert.deepEqual(writes(calls), [['set', { 'cache.old': { b: { n: 5 } } }], ['remove', ['list.a']]])
    assert.deepEqual(stored, { 'cache.old': { b: { n: 5 } } })
  })

  test('a removal takes the entry out of the map too, in a write of the map without it, and then its key away', async () => {
    const { store, stored, calls } = replacing({ 'list.a': { n: 2 }, 'cache.old': { a: { n: 1 }, b: { n: 5 } } })
    assert.deepEqual(await store.remove('a'), { n: 2 })
    assert.deepEqual(writes(calls), [['set', { 'cache.old': { b: { n: 5 } } }], ['remove', 'list.a']])
    assert.equal(await store.read('a'), undefined, 'the copy the map held does not come back')
    assert.deepEqual(stored, { 'cache.old': { b: { n: 5 } } })
  })

  test('a removal of an entry only the map holds hands it back', async () => {
    const { store, stored, calls } = replacing({ 'cache.old': { a: { n: 1 } }, 'list.b': { n: 5 } })
    assert.deepEqual(await store.remove('a'), { n: 1 })
    assert.deepEqual(writes(calls), [['set', { 'cache.old': {} }], ['remove', 'list.a']])
    assert.deepEqual(await store.ids(), ['b'])
    assert.deepEqual(stored, { 'cache.old': {}, 'list.b': { n: 5 } })
  })

  test('a removal of an entry the map does not hold leaves the map unwritten', async () => {
    const { store, calls } = replacing({ 'list.a': { n: 2 }, 'cache.old': { b: { n: 5 } } })
    assert.deepEqual(await store.remove('a'), { n: 2 })
    assert.equal(await store.remove('never'), undefined)
    assert.deepEqual(writes(calls), [['remove', 'list.a']])
  })

  test('a removal that could not write the map leaves the key', async () => {
    const stored = { 'list.a': { n: 2 }, 'cache.old': { a: { n: 1 } } }
    const invalidated = () => Promise.reject(new Error('Extension context invalidated.'))
    const store = createKeyedStore('list.', () => ({ ...memoryArea(stored), set: invalidated }), 'cache.old')
    await store.remove('a')
    assert.deepEqual(stored, { 'list.a': { n: 2 }, 'cache.old': { a: { n: 1 } } })
  })

  test('a store given no map asks for none', async () => {
    const { store, calls } = open({ 'list.a': 1, 'cache.old': { b: 2 } })
    assert.deepEqual(await store.ids(), ['a'])
    assert.equal(await store.read('b'), undefined)
    assert.deepEqual(calls, [['getKeys'], ['get', ['list.b']]])
  })
})

describe('a keyed store listing its ids while the map it replaces is split into keys', () => {
  const SPLIT = { 'list.a': { n: 1 }, 'list.b': { n: 2 } }

  /**
   * A store over storage holding only the map, whose call numbered `at` of
   * `method` is answered and then followed by the split, before the store's
   * next call: the keys and the map emptied in one write, and the emptied map
   * removed where `removed` says so.
   */
  function splitAfter(method, at, removed) {
    const stored = { 'cache.old': { a: { n: 1 }, b: { n: 2 } } }
    const area = memoryArea(stored)
    const call = area[method]
    let made = 0
    area[method] = async (argument) => {
      const answer = await call(argument)
      if (++made === at) {
        Object.assign(stored, structuredClone(SPLIT), { 'cache.old': {} })
        if (removed)
          delete stored['cache.old']
      }
      return answer
    }
    return { store: createKeyedStore('list.', () => area, 'cache.old'), stored }
  }

  for (const removed of [false, true]) {
    const left = removed ? 'and the map removed' : 'the map left empty'

    test(`the split made between its listing of the keys and its read of the map, ${left}: every id is listed`, async () => {
      assert.deepEqual(await splitAfter('getKeys', 1, removed).store.ids(), ['a', 'b'])
      assert.deepEqual(await splitAfter('getKeys', 1, removed).store.readAll(), { a: { n: 1 }, b: { n: 2 } })
    })

    test(`the split made between its read of the map and its second listing, ${left}: every id is listed once`, async () => {
      assert.deepEqual(await splitAfter('get', 1, removed).store.ids(), ['a', 'b'])
      assert.deepEqual(await splitAfter('get', 1, removed).store.readAll(), { a: { n: 1 }, b: { n: 2 } })
    })

    test(`the split made after its listing, ${left}: every entry is read from its key`, async () => {
      assert.deepEqual(await splitAfter('getKeys', 2, removed).store.readAll(), { a: { n: 1 }, b: { n: 2 } })
    })
  }

  for (const removed of [false, true]) {
    const left = removed ? 'and the map removed' : 'the map left empty'

    test(`an entry removed as the split is made after the removal's read, ${left}, is under no key`, async () => {
      const { store, stored } = splitAfter('get', 1, removed)
      assert.deepEqual(await store.remove('a'), { n: 1 })
      assert.deepEqual(Object.keys(stored).filter(key => key.startsWith('list.')), ['list.b'])
      assert.equal(await store.read('a'), undefined)
    })

    test(`an entry a rewrite drops as the split is made after the rewrite's read, ${left}, is under no key`, async () => {
      const { store, stored } = splitAfter('get', 2, removed)
      await store.rewrite(({ b }) => ({ b }))
      assert.deepEqual(Object.keys(stored).filter(key => key.startsWith('list.')), ['list.b'])
      assert.equal(await store.read('a'), undefined)
    })
  }

  test('a key removed between the two listings is not listed', async () => {
    const stored = { 'list.a': 1, 'list.b': 2, 'cache.old': {} }
    const area = memoryArea(stored)
    const { get } = area
    area.get = async (keys) => {
      delete stored['list.a']
      return get(keys)
    }
    assert.deepEqual(await createKeyedStore('list.', () => area, 'cache.old').ids(), ['b'])
  })
})

describe('a keyed store reading every entry while one is moved between keys', () => {
  test('lists and reads once more when a key it listed has gone, and so finds the entry where it went', async () => {
    const stored = { 'list.from': { n: 1 }, 'list.other': { n: 9 } }
    const { area, open: letRead, arrived } = gated(stored, 'get')
    const reading = createKeyedStore('list.', () => area).readAll()
    await arrived
    await createKeyedStore('list.', () => memoryArea(stored)).rewrite(({ from, ...rest }) => ({ ...rest, to: from }))
    letRead()
    assert.deepEqual(await reading, { other: { n: 9 }, to: { n: 1 } })
  })

  test('reads no more than twice, and hands back what the second read found', async () => {
    const stored = { 'list.a': 1, 'list.b': 2 }
    const { area, calls } = recorded(memoryArea(stored))
    const { get } = area
    area.get = async (keys) => {
      const found = await get(keys)
      delete stored['list.a']
      delete found['list.b']
      return found
    }
    assert.deepEqual(await createKeyedStore('list.', () => area).readAll(), {})
    assert.deepEqual(calls.map(([method]) => method), ['getKeys', 'get', 'getKeys', 'get'])
  })

  test('reads once when every key it listed is there', async () => {
    const { store, calls } = open({ 'list.a': 1, 'list.b': 2 })
    assert.deepEqual(await store.readAll(), { a: 1, b: 2 })
    assert.deepEqual(calls, [['getKeys'], ['get', ['list.a', 'list.b']]])
  })

  test('reads once when a key it listed is there and holds nothing readable', async () => {
    const { store, calls } = open({ 'list.a': 1, 'list.b': null })
    assert.deepEqual(await store.readAll(), { a: 1 })
    assert.deepEqual(calls, [['getKeys'], ['get', ['list.a', 'list.b']]])
  })
})

describe('a keyed store writes', () => {
  test('one entry, made from the one stored when it writes', async () => {
    const { store, stored, calls } = open({ 'list.a': { n: 1 }, 'list.b': { n: 5 } })
    const result = await store.update('a', current => ({ n: current.n + 1 }))
    assert.deepEqual(result, { before: { n: 1 }, after: { n: 2 } })
    assert.deepEqual(stored, { 'list.a': { n: 2 }, 'list.b': { n: 5 } })
    assert.deepEqual(calls, [['get', ['list.a']], ['set', { 'list.a': { n: 2 } }]], 'no other entry is read or written')
  })

  test('an entry not stored yet', async () => {
    const { store, stored } = open()
    const result = await store.update('a', current => ({ had: current === undefined }))
    assert.deepEqual(result, { before: undefined, after: { had: true } })
    assert.deepEqual(stored, { 'list.a': { had: true } })
  })

  test('nothing when the update answers null', async () => {
    const { store, stored, calls } = open({ 'list.a': { n: 1 } })
    const result = await store.update('a', () => null)
    assert.deepEqual(result, { before: { n: 1 }, after: undefined })
    assert.deepEqual(stored, { 'list.a': { n: 1 } })
    assert.deepEqual(writes(calls), [])
  })

  test('a removal of one entry, handing back what it held', async () => {
    const { store, stored, calls } = open({ 'list.a': { n: 1 }, 'list.b': { n: 2 } })
    assert.deepEqual(await store.remove('a'), { n: 1 })
    assert.deepEqual(stored, { 'list.b': { n: 2 } })
    assert.deepEqual(writes(calls), [['remove', 'list.a']])
  })

  test('no removal of an entry that is not stored', async () => {
    const { store, calls } = open({ 'list.b': { n: 2 } })
    assert.equal(await store.remove('a'), undefined)
    assert.deepEqual(writes(calls), [])
  })
})

describe('a keyed store rewrites by a plan over every entry', () => {
  test('only the entries the plan changed are set, and those it dropped removed, the sets first', async () => {
    const { store, stored, calls } = open({ 'list.keep': { n: 1 }, 'list.change': { n: 2 }, 'list.move': { n: 3 }, 'option.x': true })
    await store.rewrite(({ move, change, ...rest }) => ({ ...rest, change: { ...change, n: 20 }, moved: move }))
    assert.deepEqual(stored, { 'list.keep': { n: 1 }, 'list.change': { n: 20 }, 'list.moved': { n: 3 }, 'option.x': true })
    assert.deepEqual(writes(calls), [
      ['set', { 'list.change': { n: 20 }, 'list.moved': { n: 3 } }],
      ['remove', ['list.move']],
    ])
  })

  test('a plan handing back what it was given writes nothing', async () => {
    const { store, calls } = open({ 'list.a': { n: 1 } })
    await store.rewrite(all => all)
    await store.rewrite(all => ({ ...all }))
    assert.deepEqual(writes(calls), [])
  })

  test('an entry rebuilt equal to the one read is still set: only the same object counts as unchanged', async () => {
    const { store, calls } = open({ 'list.a': { n: 1 } })
    await store.rewrite(all => ({ a: { ...all.a } }))
    assert.deepEqual(writes(calls), [['set', { 'list.a': { n: 1 } }]])
  })

  test('a plan that only drops entries only removes', async () => {
    const { store, stored, calls } = open({ 'list.a': 1, 'list.b': 2 })
    await store.rewrite(({ a }) => ({ a }))
    assert.deepEqual(stored, { 'list.a': 1 })
    assert.deepEqual(writes(calls), [['remove', ['list.b']]])
  })

  test('an entry whose id every object has a property of is dropped like any other', async () => {
    const { store, stored } = open({ 'list.constructor': 1, 'list.toString': 2, 'list.a': 3 })
    await store.rewrite(({ a }) => ({ a }))
    assert.deepEqual(stored, { 'list.a': 3 })
  })
})

describe('a keyed store decodes a storage change event', () => {
  const { store } = open()

  test('a first write, a rewrite and a removal, by id', () => {
    const changes = store.changes({
      'list.new': { newValue: { n: 1 } },
      'list.changed': { oldValue: { n: 1 }, newValue: { n: 2 } },
      'list.gone': { oldValue: { n: 3 } },
    })
    assert.deepEqual([...changes], [
      ['new', { after: { n: 1 } }],
      ['changed', { before: { n: 1 }, after: { n: 2 } }],
      ['gone', { before: { n: 3 } }],
    ])
  })

  test('keys of other prefixes are left out', () => {
    const changes = store.changes({ 'listMisses.a': { newValue: '1' }, 'option.x': { newValue: true }, 'list.a.b': { newValue: 1 }, 'listMisses.list.b': { newValue: '2' }, 'listMisses.tag-works:playlist.fm': { newValue: '3' } })
    assert.deepEqual([...changes.keys()], ['a.b'])
  })

  test('an event with none of its keys is empty', () => {
    assert.equal(store.changes({ 'option.x': { newValue: true } }).size, 0)
  })
})

describe('a keyed store on a page the extension was reloaded under', () => {
  const invalidated = () => Promise.reject(new Error('Extension context invalidated.'))
  const dead = { get: invalidated, set: invalidated, remove: invalidated, getKeys: invalidated }

  test('reads answer empty and writes do nothing, whether its calls reject', async () => {
    const store = createKeyedStore('list.', () => dead)
    assert.deepEqual(await store.ids(), [])
    assert.equal(await store.read('a'), undefined)
    assert.deepEqual(await store.readMany(['a']), {})
    assert.deepEqual(await store.readAll(), {})
    assert.deepEqual(await store.update('a', () => ({ n: 1 })), { before: undefined, after: undefined })
    assert.equal(await store.remove('a'), undefined)
    await store.rewrite(() => ({ a: { n: 1 } }))
  })

  test('or its storage cannot be reached at all', async () => {
    const store = createKeyedStore('list.', () => {
      throw new Error('Extension context invalidated.')
    })
    assert.deepEqual(await store.readAll(), {})
    assert.deepEqual(await store.update('a', () => ({ n: 1 })), { before: undefined, after: undefined })
    assert.equal(await store.remove('a'), undefined)
  })

  test('ids answer with the keys\' own where the read of the map it replaces is refused', async () => {
    const area = { ...memoryArea({ 'list.a': 1, 'cache.old': { b: 2 } }), get: invalidated }
    assert.deepEqual(await createKeyedStore('list.', () => area, 'cache.old').ids(), ['a'])
  })

  test('a write that could not be made is not reported as made', async () => {
    const stored = { 'list.a': { n: 1 } }
    const store = createKeyedStore('list.', () => ({ ...memoryArea(stored), set: invalidated, remove: invalidated }))
    assert.deepEqual(await store.update('a', () => ({ n: 2 })), { before: { n: 1 }, after: undefined })
    assert.deepEqual(stored, { 'list.a': { n: 1 } })
  })

  test('a rewrite whose sets could not be made removes nothing', async () => {
    const stored = { 'list.a': { n: 1 } }
    const store = createKeyedStore('list.', () => ({ ...memoryArea(stored), set: invalidated }))
    await store.rewrite(({ a }) => ({ b: a }))
    assert.deepEqual(stored, { 'list.a': { n: 1 } })
  })

  test('any other failure still surfaces', async () => {
    const quota = () => Promise.reject(new Error('QUOTA_BYTES exceeded'))
    const store = createKeyedStore('list.', () => ({ ...memoryArea({ 'list.a': 1 }), set: quota }))
    await assert.rejects(() => store.update('a', () => 2), /QUOTA_BYTES/)
    const unreadable = createKeyedStore('list.', () => ({ ...dead, get: quota, getKeys: quota }))
    await assert.rejects(() => unreadable.read('a'), /QUOTA_BYTES/)
    await assert.rejects(() => unreadable.ids(), /QUOTA_BYTES/)
  })
})
