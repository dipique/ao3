import assert from 'node:assert/strict'
import { beforeEach, describe, test } from 'node:test'

import { chapterDates, keyIgnoringCase, LEGACY_MAP_KEYS, listKeyIgnoringCase, lists, misses, missesAnImportDrops, moveLegacyMaps, planLegacyMapsSplit, withLegacyMapsSplit } from '../../src/common/listStore.ts'
import { installMemoryBrowser, memoryArea, recorded } from './memoryArea.mjs'

const list = (ids, scrapedAt = 1) => ({ v: 3, scrapedAt, ids })
const BEES = 'works-filter:/tags/A.B/works?work_search[query]=x.y'

const { stores } = installMemoryBrowser()

/** `storage.local` holding `seed` and nothing else. */
function store(seed = {}) {
  for (const key of Object.keys(stores.local))
    delete stores.local[key]
  Object.assign(stores.local, structuredClone(seed))
}

/** Storage holding `seed`, with every call made to it. */
function storage(seed) {
  const stored = structuredClone(seed)
  const { area, calls } = recorded(memoryArea(stored))
  return { stored, area, calls }
}

/** Every map an older build kept, as the move asks storage for them. */
const EVERY_MAP = ['cache.searchLists', 'cache.searchMisses', 'cache.chapterDates']

describe('the list store', () => {
  beforeEach(() => store())

  /** Every change to `storage.local` while `run` runs, as its listeners hear them. */
  async function heard(run) {
    const events = []
    const listener = (changes, area) => area === 'local' && events.push(changes)
    globalThis.browser.storage.onChanged.addListener(listener)
    try {
      await run()
    }
    finally {
      globalThis.browser.storage.onChanged.removeListener(listener)
    }
    return events
  }

  /**
   * Hold each read of `storage.local` until `count` of them wait, then let
   * them through together: every writer has read before any of them writes.
   * Returns the way to put the storage back.
   */
  function readTogether(count) {
    const { local } = globalThis.browser.storage
    const { get } = local
    const waiting = []
    local.get = keys => new Promise((resolve) => {
      waiting.push(() => resolve(get(keys)))
      if (waiting.length === count)
        waiting.splice(0).forEach(go => go())
    })
    return () => {
      local.get = get
    }
  }

  test('two lists written at once are both stored, each write having read before the other wrote', async () => {
    const release = readTogether(2)
    try {
      await Promise.all([
        lists.update('marked-for-later:me', () => list('a,b')),
        lists.update(BEES, () => list('c')),
      ])
    }
    finally {
      release()
    }
    assert.deepEqual(await lists.readAll(), { 'marked-for-later:me': list('a,b'), [BEES]: list('c') })
  })

  test('what two lists failed to find, written at once, is stored for both', async () => {
    const release = readTogether(2)
    try {
      await Promise.all([
        misses.update('read-works:me', () => '2r'),
        misses.update('read-works:you', () => '5'),
      ])
    }
    finally {
      release()
    }
    assert.deepEqual(await misses.readAll(), { 'read-works:me': '2r', 'read-works:you': '5' })
  })

  test('each list is kept under a storage key of its own, and what it failed to find under another', async () => {
    await lists.update(BEES, () => list('c'))
    await misses.update(BEES, () => '2r')
    assert.equal(lists.key(BEES), `list.${BEES}`)
    assert.equal(misses.key(BEES), `listMisses.${BEES}`)
    assert.deepEqual(stores.local, { [`list.${BEES}`]: list('c'), [`listMisses.${BEES}`]: '2r' })
  })

  test('on a page the extension was reloaded under, reads answer empty and writes do nothing', async () => {
    await lists.update('a', () => list('x'))
    const { runtime } = globalThis.browser
    const { id } = runtime
    runtime.id = undefined
    try {
      assert.equal(await lists.read('a'), undefined)
      assert.deepEqual(await lists.readAll(), {})
      assert.deepEqual(await lists.ids(), [])
      assert.deepEqual(await lists.update('b', () => list('y')), { before: undefined, after: undefined })
      assert.equal(await lists.remove('a'), undefined)
      await lists.rewrite(() => ({ c: list('z') }))
    }
    finally {
      runtime.id = id
    }
    assert.deepEqual(await lists.readAll(), { a: list('x') })
  })

  test('a list written is read back by its key, among the keys stored, and with every list', async () => {
    assert.deepEqual(await lists.update('marked-for-later:me', current => (current === undefined ? list('a,b') : null)), { before: undefined, after: list('a,b') })
    await lists.update(BEES, () => list('c'))
    assert.deepEqual(await lists.read('marked-for-later:me'), list('a,b'))
    assert.equal(await lists.read('never'), undefined)
    assert.deepEqual((await lists.ids()).sort(), ['marked-for-later:me', BEES])
    assert.deepEqual(await lists.readMany([BEES, 'never']), { [BEES]: list('c') })
    assert.deepEqual(await lists.readAll(), { 'marked-for-later:me': list('a,b'), [BEES]: list('c') })
  })

  test('a write is made from the list stored then, and one that answers null writes nothing', async () => {
    await lists.update('a', () => list('x', 1))
    assert.deepEqual(await lists.update('a', current => ({ ...current, scrapedAt: 2 })), { before: list('x', 1), after: list('x', 2) })
    const events = await heard(async () => {
      assert.deepEqual(await lists.update('a', () => null), { before: list('x', 2), after: undefined })
    })
    assert.deepEqual(events, [])
    assert.deepEqual(await lists.read('a'), list('x', 2))
  })

  test('a list removed is handed back, and the others stay', async () => {
    await lists.update('a', () => list('x'))
    await lists.update('b', () => list('y'))
    assert.deepEqual(await lists.remove('a'), list('x'))
    assert.equal(await lists.remove('a'), undefined)
    assert.deepEqual(await lists.readAll(), { b: list('y') })
  })

  test('a rewrite moves, changes and drops what its plan does, and a plan that changes nothing writes nothing', async () => {
    await lists.update('keep', () => list('k'))
    await lists.update('move', () => list('m'))
    await lists.update('drop', () => list('d'))
    await lists.rewrite(({ move, drop, ...rest }) => ({ ...rest, moved: move }))
    assert.deepEqual(await lists.readAll(), { keep: list('k'), moved: list('m') })
    assert.deepEqual(await heard(() => lists.rewrite(all => ({ ...all }))), [])
  })

  test('what a list failed to find is kept apart from the list, under the same key', async () => {
    await lists.update('read-works:me', () => list('a'))
    await misses.update('read-works:me', () => '2r')
    assert.equal(await misses.read('read-works:me'), '2r')
    assert.deepEqual(await lists.readAll(), { 'read-works:me': list('a') })
    assert.equal(await misses.remove('read-works:me'), '2r')
    assert.deepEqual(await misses.readAll(), {})
    assert.deepEqual(await lists.read('read-works:me'), list('a'))
  })

  test('a storage change event says which lists it wrote and which it removed', async () => {
    const [written] = await heard(() => lists.update(BEES, () => list('c')))
    assert.deepEqual(lists.changes(written).get(BEES), { after: list('c') })
    assert.equal(misses.changes(written).size, 0)
    const [removed] = await heard(() => lists.remove(BEES))
    assert.deepEqual(lists.changes(removed).get(BEES), { before: list('c') })
    assert.equal(lists.changes({ 'option.trackedLists': { newValue: {} } }).size, 0)
  })
})

describe('the maps an older build kept every list in', () => {
  const A = list('a,b')
  const B = list('c', 2)
  const OLD = {
    'cache.searchLists': { 'marked-for-later:me': A, [BEES]: B },
    'cache.searchMisses': { 'read-works:me': '2r' },
  }
  const SPLIT = { 'list.marked-for-later:me': A, [`list.${BEES}`]: B, 'listMisses.read-works:me': '2r' }
  const MAPS = ['cache.searchLists', 'cache.searchMisses']

  /** The plan for a map holding list `x` as `mapList`, and `mapMisses` for it, over what is `stored`. */
  const planFor = (mapList, mapMisses, stored) => planLegacyMapsSplit({
    'cache.searchLists': mapList === undefined ? {} : { x: mapList },
    'cache.searchMisses': mapMisses === undefined ? {} : { x: mapMisses },
  }, stored)

  test('the storage keys they were kept under, with the one for chapter dates', () => {
    assert.deepEqual(LEGACY_MAP_KEYS, EVERY_MAP)
  })

  test('each entry is to be written under a key of its own, and the maps are to go', () => {
    assert.deepEqual(planLegacyMapsSplit(OLD, {}), { writes: SPLIT, removes: [], maps: MAPS })
  })

  test('a list stored under its key is kept unless the map holds one read later', () => {
    assert.deepEqual(planFor(list('m', 4), undefined, { 'list.x': list('s', 5) }).writes, {}, 'the stored one was read later')
    assert.deepEqual(planFor(list('m', 5), undefined, { 'list.x': list('s', 5) }).writes, {}, 'read at one time, the stored one stays')
    assert.deepEqual(planFor(list('m', 6), undefined, { 'list.x': list('s', 5) }).writes, { 'list.x': list('m', 6) }, 'the map holds the later read')
  })

  test('a list that does not say when it was read counts as read before any that does', () => {
    const undated = { v: 3, ids: 'u' }
    assert.deepEqual(planFor(list('m', 1), undefined, { 'list.x': undated }).writes, { 'list.x': list('m', 1) })
    assert.deepEqual(planFor(undated, undefined, { 'list.x': list('s', 1) }).writes, {})
    assert.deepEqual(planFor(undated, undefined, { 'list.x': { v: 3, ids: 's' } }).writes, {}, 'neither says: the stored one stays')
    assert.deepEqual(planFor({ v: 3, ids: 'u', scrapedAt: '9' }, undefined, { 'list.x': list('s', 1) }).writes, {}, 'a time that is no number says nothing')
  })

  test('what a list failed to find is written with the map\'s copy of the list, over what is stored for it', () => {
    const plan = planFor(list('m', 6), '2r', { 'list.x': list('s', 5), 'listMisses.x': '9' })
    assert.deepEqual(plan, { writes: { 'list.x': list('m', 6), 'listMisses.x': '2r' }, removes: [], maps: MAPS })
  })

  test('where the map\'s list replaces a stored one and the map found everything, what the stored one failed to find is removed', () => {
    const plan = planFor(list('m', 6), undefined, { 'list.x': list('s', 5), 'listMisses.x': '9' })
    assert.deepEqual(plan, { writes: { 'list.x': list('m', 6) }, removes: ['listMisses.x'], maps: MAPS })
    assert.deepEqual(planFor(list('m', 6), undefined, { 'list.x': list('s', 5) }).removes, [], 'nothing to remove where none is stored')
  })

  test('and so is a value stored in its place that cannot be read as one', () => {
    assert.deepEqual(planFor(list('m', 6), undefined, { 'list.x': list('s', 5), 'listMisses.x': 7 }).removes, ['listMisses.x'])
  })

  test('where the stored list is kept, what is stored of what it failed to find stays, and the map\'s is dropped', () => {
    assert.deepEqual(planFor(list('m', 4), '2r', { 'list.x': list('s', 5), 'listMisses.x': '9' }), { writes: {}, removes: [], maps: MAPS })
  })

  test('where the stored list is kept and found everything, the map\'s record of what its own copy failed to find is dropped', () => {
    assert.deepEqual(planFor(list('m', 4), '2r', { 'list.x': list('s', 5) }), { writes: {}, removes: [], maps: MAPS })
    assert.deepEqual(planFor(list('m', 5), '2r', { 'list.x': list('s', 5) }), { writes: {}, removes: [], maps: MAPS }, 'read at one time, the stored one is the one kept')
  })

  test('what a list failed to find, kept in the map with no list beside it, is written where nothing is stored under its key', () => {
    assert.deepEqual(planFor(undefined, '2r', {}).writes, { 'listMisses.x': '2r' })
  })

  test('and is dropped where a list is stored under its key, or what a list failed to find is', () => {
    assert.deepEqual(planFor(undefined, '2r', { 'listMisses.x': '9' }), { writes: {}, removes: [], maps: MAPS })
    assert.deepEqual(planFor(undefined, '2r', { 'list.x': list('s', 5) }), { writes: {}, removes: [], maps: MAPS })
  })

  test('a list written where none was stored leaves what is stored beside it', () => {
    assert.deepEqual(planFor(list('m', 6), undefined, { 'listMisses.x': '9' }), { writes: { 'list.x': list('m', 6) }, removes: [], maps: MAPS })
  })

  test('a stored value that cannot be read as an entry counts as absent', () => {
    for (const broken of [null, 'broken', [1], 7]) {
      const plan = planFor(list('m', 1), undefined, { 'list.x': broken, 'listMisses.x': '9' })
      assert.deepEqual(plan, { writes: { 'list.x': list('m', 1) }, removes: [], maps: MAPS }, `a list of ${JSON.stringify(broken)}`)
    }
    for (const broken of [null, 7, { n: 1 }, ['1']])
      assert.deepEqual(planFor(undefined, '2r', { 'listMisses.x': broken }).writes, { 'listMisses.x': '2r' }, `misses of ${JSON.stringify(broken)}`)
    for (const broken of [null, 'broken', [1], 7])
      assert.deepEqual(planFor(undefined, '2r', { 'list.x': broken }).writes, { 'listMisses.x': '2r' }, `misses beside a list of ${JSON.stringify(broken)}`)
  })

  test('an entry of a map that cannot be read as one is not written', () => {
    const plan = planLegacyMapsSplit({
      'cache.searchLists': { a: null, b: 'broken', c: [1], d: 7, e: A },
      'cache.searchMisses': { a: null, b: 7, c: { n: 1 }, e: '2r' },
    }, {})
    assert.deepEqual(plan, { writes: { 'list.e': A, 'listMisses.e': '2r' }, removes: [], maps: MAPS })
  })

  test('with every entry stored, nothing is to be written and the maps still go', () => {
    assert.deepEqual(planLegacyMapsSplit(OLD, SPLIT), { writes: {}, removes: [], maps: MAPS })
  })

  test('only a map the items hold is to go, and one that is no map is to go with nothing written', () => {
    assert.deepEqual(planLegacyMapsSplit({ 'cache.searchMisses': {}, 'option.x': true }, {}), { writes: {}, removes: [], maps: ['cache.searchMisses'] })
    for (const broken of ['broken', null, 7, [A]])
      assert.deepEqual(planLegacyMapsSplit({ 'cache.searchLists': broken }, {}), { writes: {}, removes: [], maps: ['cache.searchLists'] }, JSON.stringify(broken))
    assert.deepEqual(planLegacyMapsSplit({ 'option.x': true }, {}), { writes: {}, removes: [], maps: [] })
  })

  test('a settings file holding them comes out with a key per entry, and its other keys as they were', () => {
    const file = { 'option.verbose': true, ...OLD, 'blurbIndex': '1,2' }
    const split = withLegacyMapsSplit(file)
    assert.deepEqual(split, { 'option.verbose': true, 'blurbIndex': '1,2', ...SPLIT })
    assert.deepEqual(withLegacyMapsSplit(split), split, 'and is left alone when split again')
  })

  test('a file holding a list both ways keeps the one read later, with what that one failed to find', () => {
    const newer = list('d', 9)
    assert.deepEqual(withLegacyMapsSplit({ [`list.${BEES}`]: newer, [`listMisses.${BEES}`]: '9', 'cache.searchLists': { [BEES]: B } }), { [`list.${BEES}`]: newer, [`listMisses.${BEES}`]: '9' })
    assert.deepEqual(withLegacyMapsSplit({ [`list.${BEES}`]: A, [`listMisses.${BEES}`]: '9', 'cache.searchLists': { [BEES]: B } }), { [`list.${BEES}`]: B })
  })

  test('a file holding neither map is handed back as it is', () => {
    const file = { 'option.verbose': true, 'list.a': A }
    assert.equal(withLegacyMapsSplit(file), file)
  })

  describe('moved to a key per entry', () => {
    const methods = calls => calls.map(([method]) => method)
    const quota = async () => {
      throw new Error('QUOTA_BYTES exceeded')
    }

    test('in one write holding every key and each map emptied, then one removal of the maps; a second run reads once and writes nothing', async () => {
      const { stored, area, calls } = storage({ ...OLD, 'option.x': true })
      await moveLegacyMaps(area)
      assert.deepEqual(stored, { ...SPLIT, 'option.x': true })
      assert.deepEqual(methods(calls), ['get', 'get', 'set', 'remove'])
      assert.deepEqual(calls[0], ['get', EVERY_MAP])
      assert.deepEqual(calls[1][1].filter(key => !key.startsWith('list.') && !key.startsWith('listMisses.')), [], 'only the keys the maps would fill are read')
      assert.deepEqual(calls[2], ['set', { ...SPLIT, 'cache.searchLists': {}, 'cache.searchMisses': {} }])
      assert.deepEqual(calls[3], ['remove', MAPS])

      calls.length = 0
      await moveLegacyMaps(area)
      assert.deepEqual(calls, [['get', EVERY_MAP]])
      assert.deepEqual(stored, { ...SPLIT, 'option.x': true })
    })

    test('a write that fails leaves the maps as they were, and the move fails with it', async () => {
      const { stored, area, calls } = storage(OLD)
      await assert.rejects(() => moveLegacyMaps({ ...area, set: quota }), /QUOTA_BYTES/)
      assert.deepEqual(stored, OLD)
      assert.deepEqual(methods(calls), ['get', 'get'], 'and nothing is removed')
    })

    test('stopped after its write, it leaves the maps empty, and a list removed before the next run stays removed', async () => {
      const { stored, area } = storage(OLD)
      await assert.rejects(() => moveLegacyMaps({ ...area, remove: quota }), /QUOTA_BYTES/)
      assert.deepEqual(stored, { ...SPLIT, 'cache.searchLists': {}, 'cache.searchMisses': {} })

      delete stored['list.marked-for-later:me']
      const next = recorded(area)
      await moveLegacyMaps(next.area)
      const { 'list.marked-for-later:me': _removed, ...rest } = SPLIT
      assert.deepEqual(stored, rest)
      assert.deepEqual(next.calls, [['get', EVERY_MAP], ['remove', MAPS]], 'the empty maps go without a write')
    })

    test('with every key stored and none older, nothing is written and the maps go', async () => {
      const { stored, area, calls } = storage({ ...OLD, ...SPLIT })
      await moveLegacyMaps(area)
      assert.deepEqual(stored, SPLIT)
      assert.deepEqual(methods(calls), ['get', 'get', 'remove'])
      assert.deepEqual(calls[2], ['remove', MAPS])
    })

    describe('with a list the map read later than the one stored, which failed to find works the map\'s did not', () => {
      const REPLACED = {
        'cache.searchLists': { x: list('m', 6), y: list('m', 1) },
        'list.x': list('s', 5),
        'listMisses.x': '9',
        'list.y': list('s', 2),
        'listMisses.y': '8',
      }
      const MOVED = { 'list.x': list('m', 6), 'list.y': list('s', 2), 'listMisses.y': '8' }
      /** `area`, failing each call of `method` that `stops` says to. */
      const stopping = (area, method, stops = () => true) => ({
        ...area,
        [method]: argument => (stops(argument) ? quota() : area[method](argument)),
      })

      test('the map\'s list takes its key, and what the stored one failed to find is removed before the write', async () => {
        const { stored, area, calls } = storage(REPLACED)
        await moveLegacyMaps(area)
        assert.deepEqual(stored, MOVED)
        assert.deepEqual(calls.slice(2), [
          ['remove', ['listMisses.x']],
          ['set', { 'list.x': list('m', 6), 'cache.searchLists': {} }],
          ['remove', ['cache.searchLists']],
        ])
      })

      test('stopped after its write, nothing is left of what the stored one failed to find, and the next run only removes the empty map', async () => {
        const { stored, area } = storage(REPLACED)
        await assert.rejects(() => moveLegacyMaps(stopping(area, 'remove', keys => keys.includes('cache.searchLists'))), /QUOTA_BYTES/)
        assert.deepEqual(stored, { ...MOVED, 'cache.searchLists': {} })

        const next = recorded(area)
        await moveLegacyMaps(next.area)
        assert.deepEqual(stored, MOVED)
        assert.deepEqual(next.calls, [['get', EVERY_MAP], ['remove', ['cache.searchLists']]])
      })

      test('stopped before its write, the map is as it was, and the next run moves it', async () => {
        const { stored, area } = storage(REPLACED)
        await assert.rejects(() => moveLegacyMaps(stopping(area, 'set')), /QUOTA_BYTES/)
        assert.deepEqual(stored['cache.searchLists'], REPLACED['cache.searchLists'])
        assert.deepEqual(stored['list.x'], list('s', 5))
        await moveLegacyMaps(area)
        assert.deepEqual(stored, MOVED)
      })
    })

    test('a map that is no map goes, and nothing is written', async () => {
      const { stored, area, calls } = storage({ 'cache.searchLists': 'broken', 'list.a': A })
      await moveLegacyMaps(area)
      assert.deepEqual(stored, { 'list.a': A })
      assert.deepEqual(calls, [['get', EVERY_MAP], ['remove', ['cache.searchLists']]])
    })

    test('two runs started together make the move once', async () => {
      const { stored, area, calls } = storage(OLD)
      await Promise.all([moveLegacyMaps(area), moveLegacyMaps(area)])
      assert.deepEqual(stored, SPLIT)
      assert.deepEqual(methods(calls), ['get', 'get', 'set', 'remove', 'get'])
    })

    test('a run after one that failed still moves', async () => {
      const { stored, area } = storage(OLD)
      const failed = moveLegacyMaps({ ...area, set: quota })
      const next = moveLegacyMaps(area)
      await assert.rejects(failed, /QUOTA_BYTES/)
      await next
      assert.deepEqual(stored, SPLIT)
    })
  })

  describe('read by the list store until they are moved', () => {
    beforeEach(() => store(OLD))

    test('a page reads the same lists before the move as after it', async () => {
      const read = async () => ({
        ids: (await lists.ids()).sort(),
        all: await lists.readAll(),
        one: await lists.read(BEES),
        missed: await misses.readAll(),
      })
      const before = await read()
      assert.deepEqual(before, { ids: ['marked-for-later:me', BEES].sort(), all: OLD['cache.searchLists'], one: B, missed: OLD['cache.searchMisses'] })
      await moveLegacyMaps(globalThis.browser.storage.local)
      assert.deepEqual(stores.local, SPLIT)
      assert.deepEqual(await read(), before)
    })

    test('a list written before the move is built on the map\'s copy, and is the one kept by the move', async () => {
      await lists.update(BEES, current => ({ ...current, ids: 'c,d' }))
      await misses.update('read-works:me', current => `${current},5`)
      assert.deepEqual(stores.local[`list.${BEES}`], { ...B, ids: 'c,d' })
      await moveLegacyMaps(globalThis.browser.storage.local)
      assert.deepEqual(stores.local, { ...SPLIT, [`list.${BEES}`]: { ...B, ids: 'c,d' }, 'listMisses.read-works:me': '2r,5' })
    })

    test('a list removed before the move, and what one failed to find, are not read again and are not stored by the move', async () => {
      assert.deepEqual(await lists.remove(BEES), B)
      assert.equal(await misses.remove('read-works:me'), '2r')
      assert.equal(await lists.read(BEES), undefined)
      assert.deepEqual(await lists.ids(), ['marked-for-later:me'])
      assert.deepEqual(await misses.readAll(), {})
      await moveLegacyMaps(globalThis.browser.storage.local)
      assert.deepEqual(stores.local, { 'list.marked-for-later:me': A })
    })

    test('a list written and then removed before the move does not come back as the copy the map holds', async () => {
      const newer = { ...B, scrapedAt: 9, ids: 'c,d' }
      await lists.update(BEES, () => newer)
      assert.deepEqual(await lists.remove(BEES), newer)
      assert.equal(await lists.read(BEES), undefined)
      await moveLegacyMaps(globalThis.browser.storage.local)
      assert.equal(`list.${BEES}` in stores.local, false)
    })

    test('a list a rewrite moves to another key before the move is stored under that key alone', async () => {
      await lists.rewrite(({ [BEES]: bees, ...rest }) => ({ ...rest, elsewhere: bees }))
      await misses.rewrite(({ 'read-works:me': missed, ...rest }) => ({ ...rest, elsewhere: missed }))
      assert.deepEqual((await lists.ids()).sort(), ['elsewhere', 'marked-for-later:me'])
      await moveLegacyMaps(globalThis.browser.storage.local)
      assert.deepEqual(stores.local, { 'list.marked-for-later:me': A, 'list.elsewhere': B, 'listMisses.elsewhere': '2r' })
    })
  })
})

describe('the map an older build kept every work\'s chapter dates in', () => {
  const FIRST = ['2020-01-01', '2020-02-01']
  const SECOND = ['2021-03-04']
  const LATER = ['2022-05-06']
  const OLD = { 'cache.chapterDates': { 12: FIRST, 34: SECOND } }
  const SPLIT = { 'chapterDates.12': FIRST, 'chapterDates.34': SECOND }
  const MAP = ['cache.chapterDates']

  test('each work\'s dates are to be written under a key of the work\'s own, and the map is to go', () => {
    assert.deepEqual(planLegacyMapsSplit(OLD, {}), { writes: SPLIT, removes: [], maps: MAP })
  })

  test('dates stored under a work\'s key are kept, whatever the map holds for the work', () => {
    assert.deepEqual(planLegacyMapsSplit(OLD, { 'chapterDates.12': LATER }), { writes: { 'chapterDates.34': SECOND }, removes: [], maps: MAP })
    assert.deepEqual(planLegacyMapsSplit(OLD, { 'chapterDates.12': [], 'chapterDates.34': SECOND }), { writes: {}, removes: [], maps: MAP }, 'the dates of no chapter are dates')
  })

  test('a stored value that cannot be read as dates counts as absent, and an entry of the map that cannot be is not written', () => {
    for (const broken of [null, 'broken', 7, { n: 1 }])
      assert.deepEqual(planLegacyMapsSplit(OLD, { 'chapterDates.12': broken }).writes, SPLIT, JSON.stringify(broken))
    const map = { 1: null, 2: 'broken', 3: 7, 4: { n: 1 }, 5: FIRST }
    assert.deepEqual(planLegacyMapsSplit({ 'cache.chapterDates': map }, {}).writes, { 'chapterDates.5': FIRST })
  })

  test('a map kept as text is left where it is, for the migration that parses it; any other value that is no map goes', () => {
    assert.deepEqual(planLegacyMapsSplit({ 'cache.chapterDates': JSON.stringify(OLD['cache.chapterDates']) }, {}), { writes: {}, removes: [], maps: [] })
    for (const broken of [null, 7, [FIRST]])
      assert.deepEqual(planLegacyMapsSplit({ 'cache.chapterDates': broken }, {}), { writes: {}, removes: [], maps: MAP }, JSON.stringify(broken))
  })

  test('a list and a work of one id are told apart by their keys', () => {
    const items = { 'cache.searchLists': { 12: list('a') }, ...OLD }
    const { writes } = planLegacyMapsSplit(items, { 'list.12': list('b', 5), 'chapterDates.34': LATER })
    assert.deepEqual(writes, { 'chapterDates.12': FIRST })
  })

  test('a settings file holding it comes out with a key per work, a work\'s own key kept', () => {
    const file = { 'option.verbose': true, ...OLD, 'chapterDates.12': LATER }
    assert.deepEqual(withLegacyMapsSplit(file), { 'option.verbose': true, 'chapterDates.12': LATER, 'chapterDates.34': SECOND })
  })

  test('it is moved in the lists\' one write, after a read of only the keys each map would fill; a second run reads once and writes nothing', async () => {
    const { stored, area, calls } = storage({ ...OLD, 'cache.searchLists': { x: list('a') }, 'chapterDates.34': LATER, 'option.x': true })
    await moveLegacyMaps(area)
    const moved = { 'chapterDates.12': FIRST, 'chapterDates.34': LATER, 'list.x': list('a'), 'option.x': true }
    assert.deepEqual(stored, moved)
    assert.deepEqual(calls, [
      ['get', EVERY_MAP],
      ['get', ['list.x', 'listMisses.x', 'chapterDates.12', 'chapterDates.34']],
      ['set', { 'list.x': list('a'), 'chapterDates.12': FIRST, 'cache.searchLists': {}, 'cache.chapterDates': {} }],
      ['remove', ['cache.searchLists', 'cache.chapterDates']],
    ])

    calls.length = 0
    await moveLegacyMaps(area)
    assert.deepEqual(calls, [['get', EVERY_MAP]])
    assert.deepEqual(stored, moved)
  })

  test('kept as text, it is read and left, with no other call made', async () => {
    const seed = { 'cache.chapterDates': JSON.stringify(OLD['cache.chapterDates']) }
    const { stored, area, calls } = storage(seed)
    await moveLegacyMaps(area)
    assert.deepEqual(calls, [['get', EVERY_MAP]])
    assert.deepEqual(stored, seed)
  })

  describe('read by its store until it is moved', () => {
    beforeEach(() => store(OLD))

    test('a work\'s dates are read from the map and written under the work\'s key', async () => {
      assert.equal(chapterDates.key('12'), 'chapterDates.12')
      assert.deepEqual(await chapterDates.read('12'), FIRST)
      assert.equal(await chapterDates.read('56'), undefined)
      await chapterDates.update('12', () => LATER)
      assert.deepEqual(stores.local, { ...OLD, 'chapterDates.12': LATER })
      assert.deepEqual(await chapterDates.read('12'), LATER)
    })

    test('dates removed are taken out of the map too, and the move stores the rest', async () => {
      assert.deepEqual(await chapterDates.remove('34'), SECOND)
      assert.deepEqual(stores.local, { 'cache.chapterDates': { 12: FIRST } })
      await moveLegacyMaps(globalThis.browser.storage.local)
      assert.deepEqual(stores.local, { 'chapterDates.12': FIRST })
    })
  })
})

describe('a stored list looked up whatever case its key is spelt in', () => {
  const at = (key, scrapedAt) => ({ key, scrapedAt })

  test('is the one of that very key, whichever was read last', () => {
    assert.equal(keyIgnoringCase('marked-for-later:Me', [at('marked-for-later:ME', 9), at('marked-for-later:Me', 1)]), 'marked-for-later:Me')
  })

  test('is otherwise the one read last of those the case alone sets apart', () => {
    const stored = [at('marked-for-later:ME', 2), at('marked-for-later:Me', 9), at('marked-for-later:mE', 5), at('marked-for-later:meg', 99)]
    assert.equal(keyIgnoringCase('marked-for-later:me', stored), 'marked-for-later:Me')
    assert.equal(keyIgnoringCase('MARKED-FOR-LATER:ME', stored.slice(0, 1)), 'marked-for-later:ME')
  })

  test('is the first of two read at one time', () => {
    assert.equal(keyIgnoringCase('me', [at('ME', 3), at('Me', 3), at('mE', 2)]), 'ME')
  })

  test('is none where no key is alike', () => {
    assert.equal(keyIgnoringCase('marked-for-later:me', [at('marked-for-later:you', 1)]), null)
    assert.equal(keyIgnoringCase('marked-for-later:me', []), null)
  })

  describe('in what is stored', () => {
    test('the very key first, otherwise the list read last, a list still in the old map among them', async () => {
      store({
        'list.marked-for-later:ME': list('a', 2),
        'list.marked-for-later:Me': list('b', 1),
        'cache.searchLists': { 'marked-for-later:mE': list('c', 3) },
        'list.read-works:me': list('d', 9),
      })
      assert.equal(await listKeyIgnoringCase('marked-for-later:Me'), 'marked-for-later:Me')
      assert.equal(await listKeyIgnoringCase('marked-for-later:me'), 'marked-for-later:mE')
      delete stores.local['cache.searchLists']
      assert.equal(await listKeyIgnoringCase('marked-for-later:me'), 'marked-for-later:ME')
      assert.equal(await listKeyIgnoringCase('READ-WORKS:ME'), 'read-works:me')
      assert.equal(await listKeyIgnoringCase('marked-for-later:you'), null)
    })

    /** How many reads of storage `run` makes, key listings apart. */
    async function readsDuring(run) {
      const { local } = globalThis.browser.storage
      const { get } = local
      let reads = 0
      local.get = (keys) => {
        reads++
        return get(keys)
      }
      try {
        await run()
      }
      finally {
        local.get = get
      }
      return reads
    }

    test('one key alike is found from the key names alone', async () => {
      store({ 'list.marked-for-later:Me': list('b', 1), 'list.other': list('z', 5) })
      assert.equal(await readsDuring(async () => assert.equal(await listKeyIgnoringCase('marked-for-later:me'), 'marked-for-later:Me')), 0)
    })

    test('and so is the very key among several alike', async () => {
      store({ 'list.marked-for-later:Me': list('b', 1), 'list.marked-for-later:ME': list('a', 9) })
      assert.equal(await readsDuring(async () => assert.equal(await listKeyIgnoringCase('marked-for-later:Me'), 'marked-for-later:Me')), 0)
    })
  })
})

describe('a settings file imported over what is stored', () => {
  test('a list the file holds comes with what the file says it failed to find, so what is stored for it and the file leaves out is to go', () => {
    const file = { 'list.a': list('1'), [`list.${BEES}`]: list('2'), 'list.b': list('3'), 'listMisses.b': '5', 'listMisses.c': '6', 'option.x': true, 'listRefresh.a': {}, 'cache.list.old': {} }
    assert.deepEqual(missesAnImportDrops(file), ['listMisses.a', `listMisses.${BEES}`])
  })

  test('a file of no lists drops nothing', () => {
    assert.deepEqual(missesAnImportDrops({ 'option.x': true, 'listMisses.c': '6', 'cache.other': { 'list.a': 1 } }), [])
    assert.deepEqual(missesAnImportDrops({}), [])
  })
})
