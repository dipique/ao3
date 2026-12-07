import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import vm from 'node:vm'

import { allStoredLists, clearStoredLists, holdsLists, installMock, listsIn, listStorageKey, listWrites, missesIn, removeStoredList, seedLists, seedMisses, storedList, storedMisses, storeList } from '../e2e/helpers.mjs'
import { persistentMock, relayWrites } from '../e2e/trackedPages.mjs'
import { memoryArea, recorded } from './memoryArea.mjs'

/**
 * The storage the tests run the extension over, held to what a browser's does:
 * the unit tests' in-memory area, the page mock the e2e tests install, and the
 * one of those that keeps its store across a tab's navigations.
 */

/** As plain data of this realm: a page mock is run in a context of its own. */
const plain = value => (value === undefined ? value : JSON.parse(JSON.stringify(value)))

/** What a page's `localStorage` is to the mock that keeps its store there. */
function localStorageStub() {
  const kept = new Map()
  return { getItem: key => kept.get(key) ?? null, setItem: (key, value) => void kept.set(key, String(value)) }
}

/** A page running `script`, which installs a storage mock: its `window`. */
function pageRunning(script, localStorage = localStorageStub()) {
  const window = {}
  vm.runInNewContext(script, { window, localStorage })
  return window
}

const AREAS = {
  'the in-memory area': (seed) => {
    const heard = []
    return { local: memoryArea({ ...seed }, changes => heard.push(changes)), heard }
  },
  'the page mock': (seed) => {
    const window = pageRunning(`(${installMock})(${JSON.stringify(seed)})`)
    const heard = []
    window.browser.storage.onChanged.addListener((changes, area) => area === 'local' && heard.push(changes))
    return { local: window.browser.storage.local, heard }
  },
  'the page mock kept across loads': (seed) => {
    const window = pageRunning(persistentMock(seed))
    const heard = []
    window.browser.storage.onChanged.addListener((changes, area) => area === 'local' && heard.push(changes))
    return { local: window.browser.storage.local, heard }
  },
}

for (const [name, open] of Object.entries(AREAS)) {
  describe(`${name} answers as a browser's storage does`, () => {
    test('a value read is a copy, and so is the value stored', async () => {
      const { local } = open({ a: { n: 1 } })
      const read = (await local.get('a')).a
      read.n = 2
      assert.deepEqual(plain(await local.get('a')), { a: { n: 1 } }, 'editing what was read leaves the store alone')

      const written = { n: 3 }
      await local.set({ b: written })
      written.n = 4
      assert.deepEqual(plain(await local.get('b')), { b: { n: 3 } }, 'editing what was written leaves the store alone')
    })

    test('set reports each key\'s previous value, where it had one', async () => {
      const { local, heard } = open({ a: 1 })
      await local.set({ a: 2, b: 3 })
      assert.deepEqual(plain(heard), [{ a: { oldValue: 1, newValue: 2 }, b: { newValue: 3 } }])
      assert.equal('oldValue' in heard[0].b, false, 'a key stored for the first time has none')
    })

    test('remove reports what it took out, and nothing for a key that was not stored', async () => {
      const { local, heard } = open({ a: 1, b: 2 })
      await local.remove(['a', 'never'])
      assert.deepEqual(plain(heard), [{ a: { oldValue: 1 } }])
      assert.equal('newValue' in heard[0].a, false)
      assert.deepEqual(plain(await local.get(null)), { b: 2 })

      await local.remove('never')
      assert.equal(heard.length, 1, 'a removal of nothing is no change')
    })

    test('clear reports every key it took out', async () => {
      const { local, heard } = open({ a: 1, b: 2 })
      await local.clear()
      assert.deepEqual(plain(heard), [{ a: { oldValue: 1 }, b: { oldValue: 2 } }])
      assert.deepEqual(plain(await local.get(null)), {})
    })

    test('getKeys lists the stored keys', async () => {
      const { local } = open({ a: 1 })
      await local.set({ b: 2 })
      await local.remove('a')
      assert.deepEqual(plain(await local.getKeys()), ['b'])
    })

    test('getKeys lists them sorted, whatever order they were stored in', async () => {
      const { local } = open({ 'list.b': 1, 'option.x': 2 })
      await local.set({ 'listMisses.a': 3 })
      await local.set({ 'list.a': 4, 'cache.z': 5 })
      assert.deepEqual(plain(await local.getKeys()), ['cache.z', 'list.a', 'list.b', 'listMisses.a', 'option.x'])
    })
  })
}

describe('the page mock kept across loads', () => {
  /** What the next page of the tab starts from. */
  const nextPage = (script, localStorage) => pageRunning(script, localStorage).browser.storage.local

  test('the next page starts from what the last one set', async () => {
    const localStorage = localStorageStub()
    const script = persistentMock({ a: 1 })
    await nextPage(script, localStorage).set({ b: 2 })
    assert.deepEqual(plain(await nextPage(script, localStorage).get(null)), { a: 1, b: 2 })
  })

  test('a key one page removed is gone on the next', async () => {
    const localStorage = localStorageStub()
    const script = persistentMock({ a: 1, b: 2 })
    await nextPage(script, localStorage).remove('a')
    assert.deepEqual(plain(await nextPage(script, localStorage).get(null)), { b: 2 })
  })

  test('a store one page cleared is empty on the next', async () => {
    const localStorage = localStorageStub()
    const script = persistentMock({ a: 1, b: 2 })
    await nextPage(script, localStorage).clear()
    assert.deepEqual(plain(await nextPage(script, localStorage).get(null)), {})
  })

  test('another tab starts from its own seed', async () => {
    const localStorage = localStorageStub()
    await nextPage(persistentMock({ a: 1 }), localStorage).set({ b: 2 })
    assert.deepEqual(plain(await nextPage(persistentMock({ c: 3 }), localStorage).get(null)), { c: 3 })
  })
})

describe('a page whose writes are relayed', () => {
  /** A page with the mock over `seed`, and what it handed on. */
  function relaying(seed) {
    const window = pageRunning(`(${installMock})(${JSON.stringify(seed)}); (${relayWrites})()`)
    const handed = []
    window.__relay = (items, removed) => handed.push(plain({ items, removed }))
    return { window, local: window.browser.storage.local, handed }
  }

  test('hands on each write and each removal it makes', async () => {
    const { local, handed } = relaying({ a: 1, b: 2 })
    await local.set({ c: 3 })
    await local.remove('a')
    await local.remove(['b', 'c'])
    assert.deepEqual(handed, [
      { items: { c: 3 }, removed: null },
      { items: null, removed: ['a'] },
      { items: null, removed: ['b', 'c'] },
    ])
  })

  test('makes a write or a removal handed to it, change event and all, without handing it on', async () => {
    const { window, local, handed } = relaying({ a: 1 })
    const heard = []
    window.browser.storage.onChanged.addListener(changes => heard.push(changes))
    await window.__relayed({ b: 2 }, null)
    await window.__relayed(null, ['a'])
    assert.deepEqual(plain(await local.get(null)), { b: 2 })
    assert.deepEqual(plain(heard), [{ b: { newValue: 2 } }, { a: { oldValue: 1 } }])
    assert.deepEqual(handed, [])
  })
})

describe('a recorded area', () => {
  test('notes each call in order, and answers as the area does', async () => {
    const { area, calls } = recorded(memoryArea({ a: 1 }))
    await area.set({ b: 2 })
    assert.deepEqual(await area.get(['a', 'b']), { a: 1, b: 2 })
    await area.remove('a')
    assert.deepEqual(await area.getKeys(), ['b'])
    assert.deepEqual(calls, [['set', { b: 2 }], ['get', ['a', 'b']], ['remove', 'a'], ['getKeys']])
  })
})

describe('the list helpers own where a list is stored', () => {
  const A = { v: 3, scrapedAt: 1, ids: 'a,b' }
  const B = { v: 3, scrapedAt: 2, ids: 'c', descriptor: { sourceId: 'works-filter', label: 'Tag: Bees', listUrl: 'https://archiveofourown.org/tags/Bees/works' } }
  const ADDRESS = 'works-filter:/tags/A.B/works?work_search[query]=x.y'
  const SEED = { ...seedLists({ a: A, [ADDRESS]: B }), ...seedMisses({ a: '1' }), 'option.x': true }

  /** A page with the mock installed over `seed`, as the helpers are handed one: `evaluate` runs in it. */
  function open(seed = SEED) {
    const window = pageRunning(`(${installMock})(${JSON.stringify(seed)})`)
    const page = { evaluate: async (fn, ...args) => plain(await vm.runInNewContext(`(${fn})(...args)`, { window, args })) }
    return { window, page }
  }

  test('a seed\'s lists, and what they failed to find, are read back by key', async () => {
    const { page } = open()
    assert.deepEqual(await storedList(page, 'a'), A)
    assert.deepEqual(await storedList(page, ADDRESS), B)
    assert.equal(await storedList(page, 'never'), null)
    assert.deepEqual(await allStoredLists(page), { a: A, [ADDRESS]: B })
    assert.deepEqual(await storedMisses(page), { a: '1' })
  })

  test('the lists among storage items are found whether the items are a seed or a whole store', async () => {
    const { window } = open()
    const store = plain(await window.browser.storage.local.get(null))
    for (const items of [SEED, store]) {
      assert.deepEqual(listsIn(items), { a: A, [ADDRESS]: B })
      assert.deepEqual(missesIn(items), { a: '1' })
    }
    assert.deepEqual(listsIn({ 'option.x': true }), {})
    assert.deepEqual(missesIn(undefined), {})
  })

  test('a seed\'s list can be edited in place', () => {
    const seed = seedLists({ a: { ...A } })
    listsIn(seed).a.scrapedAt = 9
    assert.equal(listsIn(seed).a.scrapedAt, 9)
  })

  test('a list stored through them is a write of the page\'s, heard as a change, and leaves the others be', async () => {
    const { window, page } = open()
    const heard = []
    window.browser.storage.onChanged.addListener(changes => heard.push(Object.keys(changes)))
    const next = { ...A, scrapedAt: 5 }
    await storeList(page, 'a', next)
    assert.deepEqual(await storedList(page, 'a'), next)
    assert.deepEqual(await storedList(page, ADDRESS), B)
    assert.deepEqual(plain(heard), [[listStorageKey('a')]])
    assert.deepEqual(await listWrites(page, 'a'), [next])
    assert.deepEqual(await listWrites(page, 'a', 1), [], 'counted from a later write on')
    assert.deepEqual(await listWrites(page, ADDRESS), [], 'the other list was not written')
  })

  test('a list removed through them is gone, heard as a removal, and the others stay; cleared, none is left', async () => {
    const { window, page } = open()
    const heard = []
    window.browser.storage.onChanged.addListener(changes => heard.push(changes))
    await removeStoredList(page, 'a')
    assert.equal(await storedList(page, 'a'), null)
    assert.deepEqual(plain(heard), [{ [listStorageKey('a')]: { oldValue: A } }])
    assert.deepEqual(await allStoredLists(page), { [ADDRESS]: B })
    await clearStoredLists(page)
    assert.deepEqual(await allStoredLists(page), {})
    assert.deepEqual(await storedMisses(page), { a: '1' }, 'what a list failed to find is not a list')
    assert.equal(plain(await window.browser.storage.local.get('option.x'))['option.x'], true, 'nothing else goes')
  })

  test('the removal of a list is among its writes, in the order they were made, as a write of nothing', async () => {
    const { window, page } = open()
    const next = { ...A, scrapedAt: 5 }
    await removeStoredList(page, 'never')
    assert.deepEqual(await listWrites(page, 'never'), [], 'a list that was not stored was not removed')
    await storeList(page, 'a', next)
    await removeStoredList(page, 'a')
    await storeList(page, 'a', A)
    await window.browser.storage.local.remove([listStorageKey('a'), 'option.x'])
    assert.deepEqual(await listWrites(page, 'a'), [next, null, A, null])
    assert.deepEqual(await listWrites(page, 'a', 1), [null, A, null], 'counted from a later write on')
    assert.deepEqual(await listWrites(page, 'a', 2), [null], 'a removal after the last write counted')
    assert.deepEqual(await listWrites(page, ADDRESS), [], 'the other list was neither written nor removed')
    await window.browser.storage.local.clear()
    assert.deepEqual(await listWrites(page, ADDRESS), [null], 'a store cleared removes every list')
  })

  test('a test that empties the writes of the page starts the removals over too', async () => {
    const { window, page } = open()
    await storeList(page, 'a', A)
    await removeStoredList(page, 'a')
    window.__writes.length = 0
    assert.deepEqual(await listWrites(page, 'a'), [])
    await storeList(page, 'a', A)
    assert.deepEqual(await listWrites(page, 'a'), [A])
  })

  test('the key a list is written under is its own, and holds lists; an option\'s does not, nor a refresh\'s claim on a list', () => {
    assert.notEqual(listStorageKey('a'), listStorageKey(ADDRESS))
    assert.equal(holdsLists(listStorageKey('a')), true)
    assert.equal(holdsLists(listStorageKey(ADDRESS)), true)
    assert.equal(Object.keys(seedMisses({ a: '1' })).every(holdsLists), true)
    assert.equal(holdsLists('option.x'), false)
    assert.equal(holdsLists('blurb.a'), false)
    assert.equal(holdsLists('listRefresh.a'), false)
  })
})
