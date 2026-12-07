import assert from 'node:assert/strict'
import { after, before, describe, test } from 'node:test'

import { copyKeyOf } from '../../src/common/listLinks.ts'
import { readQuery, unpackRows } from '../../src/common/trackedReads.ts'
import { holdsLists, installMock, listsIn, missesIn, seedLists, seedMisses, storedLists, until } from '../e2e/helpers.mjs'
import { loadModuleInPage, skipWithoutChrome } from '../siteExport/helpers.mjs'

/**
 * The background's half of saved lists, over a `storage.local` mock: the
 * migration an install or update runs, and the planner it runs again whenever
 * the tracked lists or the stored lists change. What the planner decides is
 * tested next door (`savedLists.test.mjs`); this is what ends up in storage.
 */

const skip = skipWithoutChrome

const AO3 = 'https://archiveofourown.org'
const TRACKED_LISTS = { enabled: true, target: 40, reviewedThrough: 20_000 }

/** Tracked, with a view filter. */
const HP = { id: 'hp1', kind: 'works-filter', url: '/tags/Harry%20Potter/works', alias: 'Harry Potter, no Draco', type: 'fandom', entity: 'Harry Potter', filter: { facets: { characters: { ex: ['Draco Malfoy'] } } }, tracked: true, since: 20_000 }
/** Paused, with two copies stored at its address: by date and by kudos. */
const COFFEE = { id: 'c0ffee', kind: 'text-search', url: '/works/search?work_search[query]=coffee', alias: 'Coffee shop AUs', type: 'search', entity: 'coffee', tracked: false, since: 19_990 }
/** Paused, and never titled. */
const SERIES = { id: 'ser1es', kind: 'series-works', url: '/series/9991', alias: '', tracked: false, since: 19_990 }
/** Paused, at an address that isn't the archive's. */
const ELSEWHERE = { id: 'e1sew', kind: 'tag-works', url: 'https://example.com/tags/x', alias: 'Elsewhere', tracked: false, since: 19_990 }

/** The record a legacy entry becomes: its id, query and title, and nothing that says it was paused. */
function recordOf({ id, kind, url, alias, type, entity, filter }) {
  return Object.fromEntries(Object.entries({ id, kind, url, title: alias, type, entity, filter }).filter(([, value]) => value !== undefined))
}

const blurb = id => `<li class="work blurb group" id="work_${id}" role="article"><h4 class="heading"><a href="/works/${id}">Work ${id}</a></h4></li>`

/** Copies of searches, the built-ins, the review's window and an undescribed list. */
const STORED = storedLists({
  'text-search:coffee-by-date': { scrapedAt: 1_000, blurbsHtml: [blurb(1)], descriptor: { sourceId: 'text-search', label: 'Search: coffee', listUrl: `${AO3}/works/search?work_search%5Bquery%5D=coffee` } },
  'text-search:coffee-by-kudos': { scrapedAt: 2_000, blurbsHtml: [blurb(2)], descriptor: { sourceId: 'text-search', label: 'Search: coffee', listUrl: `${AO3}/works/search?work_search%5Bquery%5D=coffee&work_search%5Bsort_column%5D=kudos_count` } },
  'text-search:tea': { scrapedAt: 3_000, blurbsHtml: [blurb(3)], descriptor: { sourceId: 'text-search', label: 'Search: tea', listUrl: `${AO3}/works/search?work_search%5Bquery%5D=tea` } },
  'tag-works:old%20tag': { scrapedAt: 500, blurbsHtml: [blurb(4)] },
  'marked-for-later:me': { scrapedAt: 4_000, blurbsHtml: [blurb(5)], descriptor: { sourceId: 'marked-for-later', label: 'Marked for Later', listUrl: `${AO3}/users/me/readings?show=to-read` } },
  'tracked-review': { scrapedAt: 5_000, blurbsHtml: [blurb(6)], descriptor: { sourceId: 'tracked-review', label: 'Tracked review', listUrl: `${AO3}/users/me/readings#ao3e-tracked` } },
})

/** The record the planner makes for the stored search no entry is, under the search's default title. */
const TEA = { kind: 'text-search', url: '/works/search?work_search[query]=tea', title: 'Search: tea', type: 'search', entity: 'tea' }

/**
 * A collection's listing as its sidebar submits it: the collection's own path
 * with its number added, which a listing's address leaves out. A copy kept
 * while the address still held the number is under `NUMBERED`; the search view
 * looks for it at `ADDRESS`.
 */
const YULE = (() => {
  const LINK = '/collections/yuletide/works'
  const SUBMIT = `${LINK}?work_search[sort_column]=revised_at&collection_id=1`
  const descriptor = { sourceId: 'works-filter', label: 'Collection: yuletide', listUrl: `${AO3}${SUBMIT}` }
  return {
    LINK,
    SUBMIT,
    NUMBERED: 'works-filter:/collections/yuletide/works?collection_id=1',
    ADDRESS: 'works-filter:/collections/yuletide/works',
    descriptor,
    /** The copy of it, as stored. */
    copy: { v: 3, scrapedAt: 1_000, ids: '7', descriptor },
  }
})()

/**
 * A legacy install's storage: tracked and paused entries, no saved-list
 * records, and its stored lists in the one value such an install kept them in.
 */
const LEGACY = {
  'option.trackedLists': { ...TRACKED_LISTS, lists: [HP, COFFEE, SERIES, ELSEWHERE] },
  ...Object.fromEntries(Object.entries(STORED).filter(([key]) => !holdsLists(key))),
  'cache.searchLists': listsIn(STORED),
}

describe('saved lists in the background', { skip }, () => {
  let page
  let close

  before(async () => {
    ({ page, close } = await loadModuleInPage('test/trackedLists/backgroundEntry.ts', 'Background', {
      prepare: blank => blank.evaluate(installMock, {}),
    }))
    await page.evaluate(() => {
      window.store = async () => window.browser.storage.local.get(null)
      window.reset = async (seed = {}) => {
        await window.browser.storage.local.clear()
        await window.browser.storage.local.set(seed)
        window.__writes.length = 0
      }
      /** Every option write since the last reset, by key. */
      window.optionWrites = () => window.__writes.flatMap(write => Object.keys(write).filter(key => key.startsWith('option.')))
      /** Let a storage listener's run start, then wait for it and any after it. */
      window.settled = async () => {
        await new Promise(resolve => setTimeout(resolve, 20))
        await window.Background.reconcileSavedLists()
      }
    })
  }, { timeout: 120000 })

  after(async () => close?.())

  test('a legacy install migrates: paused entries leave what syncs for records of their own, and every list has one', async () => {
    const result = await page.evaluate(async (seed) => {
      await window.reset(seed)
      await window.Background.migrate()
      const migrated = await window.store()
      const lists = window.__lists.all()
      // Idempotent: the next update, or an import, changes nothing.
      window.__writes.length = 0
      await window.Background.migrate()
      await window.Background.reconcileSavedLists()
      return { migrated, tracked: migrated['option.trackedLists'], saved: migrated['option.savedLists'], lists, again: window.optionWrites() }
    }, LEGACY)

    assert.deepEqual(result.tracked, { ...TRACKED_LISTS, lists: [HP] }, 'only the tracked list still syncs')
    const { v, lists } = result.saved
    assert.equal(v, 1)
    const made = Object.values(lists).filter(record => !['hp1', 'c0ffee', 'ser1es', 'e1sew'].includes(record.id))
    assert.deepEqual(lists, {
      hp1: recordOf(HP),
      c0ffee: recordOf(COFFEE),
      ser1es: { ...recordOf(SERIES), title: 'Series: 9991' },
      e1sew: recordOf(ELSEWHERE),
      [made[0]?.id]: { id: made[0]?.id, ...TEA },
    }, 'one record more, for the stored search no entry is; none for the copies of a list, the built-ins, the window or an undescribed list; the list never titled takes its default')
    assert.equal(Object.values(lists).some(record => 'mirror' in record), false, 'a migrated record is this browser\'s own')
    assert.deepEqual(result.lists, listsIn(STORED), 'each stored list is as it was, under a key of its own')
    assert.equal('cache.searchLists' in result.migrated, false, 'and the value that held them is gone')
    assert.deepEqual(result.again, [], 'a second run writes nothing')
  })

  test('the planner follows every change to the tracked or the stored lists', async () => {
    const steps = await page.evaluate(async ({ HP, AO3 }) => {
      const local = window.browser.storage.local
      const tracked = async () => (await local.get('option.trackedLists'))['option.trackedLists']
      const records = async () => (await local.get('option.savedLists'))['option.savedLists'].lists
      window.Background.watchSavedLists(Promise.resolve(true))
      await window.settled()
      const out = {}

      // A pull brings an entry this browser has never seen.
      const arrived = { id: 'arr1v', kind: 'series-works', url: '/series/77', alias: 'From elsewhere', type: 'series', entity: 'The Other Series', tracked: true, since: 20_100 }
      await local.set({ 'option.trackedLists': { ...await tracked(), lists: [HP, arrived] } })
      await window.settled()
      out.arrived = (await records()).arr1v

      // Tracking it stops on that other browser, and nothing of it is held here.
      await local.set({ 'option.trackedLists': { ...await tracked(), lists: [HP] } })
      await window.settled()
      out.left = (await records()).arr1v ?? null

      // A backup from before saved lists is restored: its paused entry comes back.
      const restored = { id: 'r3st0', kind: 'tag-works', url: '/tags/marriage%20problems', alias: 'Marriage', tracked: false, since: 19_000 }
      await local.set({ 'option.trackedLists': { ...await tracked(), lists: [HP, restored] } })
      await window.settled()
      out.restoredTracked = (await tracked()).lists.map(entry => entry.id)
      out.restored = (await records()).r3st0

      // A search view stores a list at an address no record has.
      await window.__lists.write('series-works:88', { v: 3, scrapedAt: 9_000, ids: '', descriptor: { sourceId: 'series-works', label: 'Series: Eighty-Eight', listUrl: `${AO3}/series/88` } })
      await window.settled()
      out.stored = Object.values(await records()).find(record => record.url === '/series/88') ?? null
      out.recordCount = Object.keys(await records()).length

      // And a change elsewhere wakes nothing.
      window.__writes.length = 0
      await local.set({ 'option.wordsPerMinute': 300 })
      await window.settled()
      out.quiet = window.optionWrites()
      return out
    }, { HP, AO3 })

    assert.deepEqual(steps.arrived, { id: 'arr1v', kind: 'series-works', url: '/series/77', title: 'From elsewhere', type: 'series', entity: 'The Other Series', mirror: true })
    assert.equal(steps.left, null, 'a mirror with nothing held here goes with its entry')
    assert.deepEqual(steps.restoredTracked, ['hp1'], 'the restored paused entry leaves what syncs')
    assert.deepEqual(steps.restored, { id: 'r3st0', kind: 'tag-works', url: '/tags/marriage%20problems', title: 'Marriage' }, 'and keeps its title as a saved list')
    assert.deepEqual(steps.stored && { ...steps.stored, id: undefined }, { id: undefined, kind: 'series-works', url: '/series/88', title: 'Series: Eighty-Eight', type: 'series', entity: 'Eighty-Eight' })
    assert.equal(steps.recordCount, 7, 'every record from before is kept')
    assert.deepEqual(steps.quiet, ['option.wordsPerMinute'])
  })

  test('a stored list removed runs the planner', async () => {
    const result = await page.evaluate(async ({ HP, AO3, TRACKED_LISTS }) => {
      const local = window.browser.storage.local
      const records = async () => (await local.get('option.savedLists'))['option.savedLists'].lists
      await window.reset({ 'option.trackedLists': { ...TRACKED_LISTS, lists: [HP] }, 'option.savedLists': { v: 1, lists: {} } })
      window.Background.watchSavedLists(Promise.resolve(true))
      await window.settled()

      // A list tracked on another browser arrives, and a copy of it is stored here.
      const elsewhere = { id: 'k3pt', kind: 'series-works', url: '/series/55', alias: 'Kept', type: 'series', entity: 'Fifty-Five', tracked: true, since: 20_100 }
      await local.set({ 'option.trackedLists': { ...TRACKED_LISTS, lists: [HP, elsewhere] } })
      await window.__lists.write('series-works:55', { v: 3, scrapedAt: 9_000, ids: '', descriptor: { sourceId: 'series-works', label: 'Series: Fifty-Five', listUrl: `${AO3}/series/55` } })
      await window.settled()
      const mirrored = (await records()).k3pt ?? null

      // Its tracking stops there, in a write this background never hears of.
      // Then the copy is removed: the one change that can let its record go.
      window.__storeQuietly({ 'option.trackedLists': { ...TRACKED_LISTS, lists: [HP] } })
      await window.__lists.remove('series-works:55')
      for (let tries = 0; tries < 100 && (await records()).k3pt; tries++)
        await new Promise(resolve => setTimeout(resolve, 20))
      return { mirrored, after: (await records()).k3pt ?? null }
    }, { HP, AO3, TRACKED_LISTS })

    assert.equal(result.mirrored?.mirror, true, 'its record is a mirror while it is tracked elsewhere')
    assert.equal(result.after, null, 'with its copy gone and its tracking stopped, the record goes')
  })

  describe('the lists an older build kept in one value', () => {
    const later = (scrapedAt, ids) => ({ v: 3, scrapedAt, ids, descriptor: { sourceId: 'marked-for-later', label: 'Marked for Later', listUrl: `${AO3}/users/me/readings?show=to-read` } })
    const review = (scrapedAt, ids) => ({ v: 3, scrapedAt, ids, descriptor: { sourceId: 'tracked-review', label: 'Tracked review', listUrl: `${AO3}/users/me/readings#ao3e-tracked` } })
    const search = (query, scrapedAt) => ({ v: 3, scrapedAt, ids: '', descriptor: { sourceId: 'text-search', label: `Search: ${query}`, listUrl: `${AO3}/works/search?work_search%5Bquery%5D=${query}` } })
    const MAPS = ['cache.searchLists', 'cache.searchMisses']
    const NO_LISTS = { 'option.trackedLists': { ...TRACKED_LISTS, lists: [] }, 'option.savedLists': { v: 1, lists: {} } }
    const heldMaps = store => MAPS.filter(key => key in store)

    test('each move to a key of their own with what they failed to find, the copy read later kept where a key holds one too; a second run writes nothing', async () => {
      const seed = {
        ...NO_LISTS,
        'cache.searchLists': { 'marked-for-later:me': later(4_000, '5,6'), 'tracked-review': review(5_000, '6'), 'text-search:tea': search('tea', 3_000) },
        'cache.searchMisses': { 'read-works:me': '2', 'marked-for-later:me': '4' },
        // Stored under their keys: one by a page since the update, read later
        // than the old value's, and one the old value has a later read of.
        ...seedLists({ 'tracked-review': review(6_000, '6,7'), 'marked-for-later:me': later(3_000, '5') }),
        ...seedMisses({ 'tracked-review': '8', 'marked-for-later:me': '9' }),
      }

      const result = await page.evaluate(async (seed) => {
        await window.reset(seed)
        await window.Background.migrate()
        const migrated = await window.store()
        window.__writes.length = 0
        await window.Background.migrate()
        return { migrated, again: window.__writes.flatMap(write => Object.keys(write)), removed: window.__removals.flatMap(removal => removal.keys), after: await window.store() }
      }, seed)

      assert.deepEqual(listsIn(result.migrated), { 'tracked-review': review(6_000, '6,7'), 'marked-for-later:me': later(4_000, '5,6'), 'text-search:tea': search('tea', 3_000) })
      assert.deepEqual(missesIn(result.migrated), { 'read-works:me': '2', 'marked-for-later:me': '4', 'tracked-review': '8' }, 'what a list failed to find follows the copy kept')
      assert.deepEqual(heldMaps(result.migrated), [], 'the values that held them are gone')
      assert.deepEqual(Object.values(result.migrated['option.savedLists'].lists).map(record => record.title), ['Search: tea'], 'a search only the old value held has its saved list from the same run')
      assert.deepEqual(result.again, [], 'a second run writes nothing')
      assert.deepEqual(result.removed, [], 'and removes nothing')
      assert.deepEqual(result.after, result.migrated)
    })

    test('a copy the old value holds under a key that is not its listing\'s address is moved and refiled by one run', async () => {
      const { NUMBERED, ADDRESS, copy } = YULE
      const seed = { ...NO_LISTS, 'cache.searchLists': { [NUMBERED]: copy }, 'cache.searchMisses': { [NUMBERED]: '1' } }

      const result = await page.evaluate(async (seed) => {
        await window.reset(seed)
        await window.Background.migrate()
        const migrated = await window.store()
        window.__writes.length = 0
        await window.Background.migrate()
        return { migrated, again: window.__writes.flatMap(write => Object.keys(write)), removed: window.__removals.flatMap(removal => removal.keys) }
      }, seed)

      assert.deepEqual(listsIn(result.migrated), { [ADDRESS]: copy })
      assert.deepEqual(missesIn(result.migrated), { [ADDRESS]: '1' })
      assert.deepEqual(heldMaps(result.migrated), [])
      assert.deepEqual([result.again, result.removed], [[], []], 'and a second run changes nothing')
    })

    test('a list the pre-blurb snapshots hold too is kept as the old value held it', async () => {
      const seed = {
        ...NO_LISTS,
        'cache.searchSnapshots': Object.fromEntries(['marked-for-later:me', 'tag-works:only', 'tag-works:unreadable'].map((key, at) => [key, { version: 2, scrapedAt: 1_000, blurbsHtml: [blurb(11 + at)] }])),
        'cache.searchLists': { 'marked-for-later:me': later(5_000, '1,2,3'), 'tag-works:unreadable': 'broken' },
      }
      const migrated = await page.evaluate(async (seed) => {
        await window.reset(seed)
        await window.Background.migrate()
        return window.store()
      }, seed)
      assert.deepEqual(listsIn(migrated)['marked-for-later:me'], later(5_000, '1,2,3'))
      assert.deepEqual(Object.keys(listsIn(migrated)).sort(), ['marked-for-later:me', 'tag-works:only', 'tag-works:unreadable'], 'and a snapshot of a list it did not hold, or held as nothing a list can be read from, becomes a list')
      assert.equal(typeof listsIn(migrated)['tag-works:unreadable'].ids, 'string')
      assert.deepEqual(heldMaps(migrated), [])
    })

    test('a move stopped after its write leaves nothing to bring back: a list removed before the next run stays removed', async () => {
      const seed = {
        ...NO_LISTS,
        'cache.searchLists': { 'marked-for-later:me': later(5_000, '1,2,3'), 'text-search:tea': search('tea', 3_000) },
        'cache.searchMisses': { 'text-search:tea': '7' },
      }
      const result = await page.evaluate(async (seed, MAPS) => {
        await window.reset(seed)
        const local = window.browser.storage.local
        const { remove } = local
        local.remove = keys => ([].concat(keys).some(key => MAPS.includes(key)) ? Promise.reject(new Error('stopped')) : remove(keys))
        let stopped = null
        try {
          await window.Background.migrate()
        }
        catch (error) {
          stopped = error.message
        }
        finally {
          local.remove = remove
        }
        const between = await window.store()
        await local.remove(['list.text-search:tea', 'listMisses.text-search:tea'])
        await window.Background.migrate()
        return { stopped, between, after: await window.store() }
      }, seed, MAPS)

      assert.equal(result.stopped, null, 'the migration goes on past it')
      assert.deepEqual(MAPS.map(key => result.between[key]), [{}, {}], 'the old values are left empty')
      assert.deepEqual(Object.keys(listsIn(result.between)).sort(), ['marked-for-later:me', 'text-search:tea'])
      assert.deepEqual(listsIn(result.after), { 'marked-for-later:me': later(5_000, '1,2,3') })
      assert.deepEqual(missesIn(result.after), {})
      assert.deepEqual(heldMaps(result.after), [])
    })

    test('a write that fails leaves them where they were, still read, and the migrations after the move still run', async () => {
      const seed = { ...NO_LISTS, 'cache.searchLists': { 'marked-for-later:me': later(5_000, '1,2,3'), 'text-search:tea': search('tea', 3_000) } }
      const result = await page.evaluate(async (seed) => {
        await window.reset(seed)
        const local = window.browser.storage.local
        const { set } = local
        local.set = items => (Object.keys(items).some(key => key.startsWith('list.')) ? Promise.reject(new Error('QUOTA_BYTES quota exceeded')) : set(items))
        let failed = null
        try {
          await window.Background.migrate()
        }
        catch (error) {
          failed = error.message
        }
        finally {
          local.set = set
        }
        return { failed, read: await window.Background.lists.readAll(), after: await window.store() }
      }, seed)

      assert.equal(result.failed, null, 'the migration is not stopped by it')
      assert.deepEqual(result.after['cache.searchLists'], seed['cache.searchLists'])
      assert.deepEqual(listsIn(result.after), {}, 'no key was written')
      assert.deepEqual(result.read, seed['cache.searchLists'], 'and the lists are read from where they are')
      assert.deepEqual(Object.values(result.after['option.savedLists'].lists).map(record => record.title), ['Search: tea'], 'by the migration that gives each stored search its saved list, too')
    })

    test('the move is done before the migration after it reads what is stored', async () => {
      const seed = { ...NO_LISTS, 'cache.searchLists': { 'marked-for-later:me': later(5_000, '1,2,3') } }
      const order = await page.evaluate(async (seed) => {
        await window.reset(seed)
        const local = window.browser.storage.local
        const { get, remove } = local
        const order = []
        const named = keys => (typeof keys === 'string' ? [keys] : Array.isArray(keys) ? keys : Object.keys(keys ?? {}))
        local.get = (keys) => {
          order.push(['get', named(keys)])
          return get(keys)
        }
        local.remove = (keys) => {
          order.push(['remove', named(keys)])
          return remove(keys)
        }
        try {
          await window.Background.migrate()
        }
        finally {
          Object.assign(local, { get, remove })
        }
        return order
      }, seed)

      const at = (call, key) => order.findIndex(([made, keys]) => made === call && keys.includes(key))
      assert.notEqual(at('remove', 'cache.searchLists'), -1)
      assert.notEqual(at('get', 'cache.searchSnapshots'), -1)
      assert.ok(at('remove', 'cache.searchLists') < at('get', 'cache.searchSnapshots'))
    })

    test('the planner run before the move keeps the record of a list only the old value holds, as it was', async () => {
      const record = { id: 'k3pt', kind: 'series-works', url: '/series/55', title: 'Kept', type: 'series', entity: 'Fifty-Five', mirror: true }
      const copy = { v: 3, scrapedAt: 9_000, ids: '', descriptor: { sourceId: 'series-works', label: 'Series: Fifty-Five', listUrl: `${AO3}/series/55` } }
      const seed = {
        'option.trackedLists': { ...TRACKED_LISTS, lists: [] },
        'option.savedLists': { v: 1, lists: { k3pt: record } },
        'cache.searchLists': { 'series-works:55': copy },
      }
      const result = await page.evaluate(async (seed) => {
        const records = async () => (await window.store())['option.savedLists'].lists
        await window.reset(seed)
        await window.Background.reconcileSavedLists()
        const between = await records()
        await window.Background.migrate()
        return { between, after: await records(), lists: window.__lists.all() }
      }, seed)

      assert.equal(result.between.k3pt?.id, 'k3pt')
      assert.equal(result.between.k3pt?.title, 'Kept')
      assert.deepEqual(Object.keys(result.between), ['k3pt'], 'and no second record is made for it')
      assert.deepEqual(result.after, result.between, 'the move changes none of it')
      assert.deepEqual(result.lists, { 'series-works:55': copy })
    })

    test('the planner run while they are moved, with storage answering its calls in the order made, keeps that record too', async () => {
      const record = { id: 'k3pt', kind: 'series-works', url: '/series/55', title: 'Kept', type: 'series', entity: 'Fifty-Five', mirror: true }
      const copy = { v: 3, scrapedAt: 9_000, ids: '', descriptor: { sourceId: 'series-works', label: 'Series: Fifty-Five', listUrl: `${AO3}/series/55` } }
      const seed = {
        'option.trackedLists': { ...TRACKED_LISTS, lists: [] },
        'option.savedLists': { v: 1, lists: { k3pt: record } },
        'cache.searchLists': { 'series-works:55': copy },
      }
      const result = await page.evaluate(async (seed) => {
        await window.reset(seed)
        const local = window.browser.storage.local
        const real = { get: local.get, set: local.set, remove: local.remove, getKeys: local.getKeys }
        // Each call is answered a turn of the event loop after the one made
        // before it, as one process serving every caller would answer them.
        let last = Promise.resolve()
        let reconciling = null
        const order = []
        for (const method of Object.keys(real)) {
          local[method] = (argument) => {
            const answer = last.then(() => new Promise(resolve => setTimeout(resolve))).then(() => real[method](argument))
            last = answer.catch(() => {})
            order.push(method)
            // The planner starts as the move asks what the keys it would fill hold.
            if (!reconciling && method === 'get' && [].concat(argument).some(key => String(key).startsWith('list.')))
              reconciling = window.Background.reconcileSavedLists()
            return answer
          }
        }
        try {
          await window.Background.moveLegacyMapsAtStart(Promise.resolve(true))
          await reconciling
        }
        finally {
          Object.assign(local, real)
        }
        return { started: reconciling !== null, order, records: (await window.store())['option.savedLists'].lists, lists: window.__lists.all(), store: await window.store() }
      }, seed)

      assert.equal(result.started, true)
      assert.ok(result.order.indexOf('getKeys') < result.order.indexOf('set'), 'the planner listed the keys before the move wrote them')
      assert.deepEqual(result.lists, { 'series-works:55': copy }, 'the move landed')
      assert.deepEqual(heldMaps(result.store), [])
      assert.deepEqual(Object.values(result.records).map(({ id, title }) => [id, title]), [['k3pt', 'Kept']], 'and the record is the one it was, id and title')
    })

    test('at each start they are moved by the build on disk, whatever becomes of the migration, and left by a build that is not', async () => {
      const seed = {
        // A string here stops a migration older than the move.
        'option.theme': 'dark',
        'cache.searchLists': { 'marked-for-later:me': later(5_000, '1,2,3') },
        'cache.searchMisses': { 'read-works:me': '2' },
      }
      const result = await page.evaluate(async (seed) => {
        await window.reset(seed)
        let failed = null
        try {
          await window.Background.migrate()
        }
        catch (error) {
          failed = error.message
        }
        const unmoved = { store: await window.store(), read: await window.Background.lists.readAll() }
        await window.Background.moveLegacyMapsAtStart(Promise.resolve(false))
        const stale = await window.store()
        await window.Background.moveLegacyMapsAtStart(Promise.resolve(true))
        return { failed, unmoved, stale, moved: await window.store(), read: await window.Background.lists.readAll() }
      }, seed)

      assert.ok(result.failed, 'the migration stopped before its move')
      assert.deepEqual(heldMaps(result.unmoved.store), MAPS)
      assert.deepEqual(result.unmoved.read, seed['cache.searchLists'], 'a page still reads the lists')
      assert.deepEqual(MAPS.map(key => result.stale[key]), MAPS.map(key => seed[key]), 'a build that is not the one on disk moves nothing')
      assert.deepEqual(listsIn(result.stale), {})
      assert.deepEqual(listsIn(result.moved), seed['cache.searchLists'])
      assert.deepEqual(missesIn(result.moved), seed['cache.searchMisses'])
      assert.deepEqual(heldMaps(result.moved), [])
      assert.deepEqual(result.read, result.unmoved.read)
    })

    test('a start-up move that fails is not thrown at the background, and leaves them read from where they are', async () => {
      const seed = { ...NO_LISTS, 'cache.searchLists': { 'marked-for-later:me': later(5_000, '1,2,3') } }
      const result = await page.evaluate(async (seed) => {
        await window.reset(seed)
        const local = window.browser.storage.local
        const { set } = local
        local.set = () => Promise.reject(new Error('QUOTA_BYTES quota exceeded'))
        let thrown = null
        try {
          await window.Background.moveLegacyMapsAtStart(Promise.resolve(true))
        }
        catch (error) {
          thrown = error.message
        }
        finally {
          local.set = set
        }
        return { thrown, read: await window.Background.lists.readAll(), after: await window.store() }
      }, seed)

      assert.equal(result.thrown, null)
      assert.deepEqual(result.after, seed)
      assert.deepEqual(result.read, seed['cache.searchLists'])
    })

    test('nor is a check of the build on disk that fails, which moves nothing', async () => {
      const seed = { ...NO_LISTS, 'cache.searchLists': { 'marked-for-later:me': later(5_000, '1,2,3') } }
      const result = await page.evaluate(async (seed) => {
        await window.reset(seed)
        let thrown = null
        try {
          await window.Background.moveLegacyMapsAtStart(Promise.reject(new Error('no answer')))
        }
        catch (error) {
          thrown = error.message
        }
        return { thrown, after: await window.store() }
      }, seed)

      assert.equal(result.thrown, null)
      assert.deepEqual(result.after, seed)
    })
  })

  test('the chapter dates an older build kept in one value, as text in the oldest, are parsed and then moved to a key per work; a second run writes nothing', async () => {
    const dates = { 12: ['2020-01-01', '2020-02-01'], 34: ['2021-03-04'] }
    const seed = {
      'option.trackedLists': { ...TRACKED_LISTS, lists: [] },
      'option.savedLists': { v: 1, lists: {} },
      'cache.chapterDates': JSON.stringify(dates),
      'chapterDates.34': ['2022-05-06'],
    }
    const result = await page.evaluate(async (seed) => {
      await window.reset(seed)
      await window.Background.moveLegacyMapsAtStart(Promise.resolve(true))
      const started = await window.store()
      await window.Background.migrate()
      const migrated = await window.store()
      window.__writes.length = 0
      await window.Background.migrate()
      return { started, migrated, again: window.__writes.flatMap(write => Object.keys(write)), removed: window.__removals.flatMap(removal => removal.keys) }
    }, seed)

    assert.deepEqual(result.started, seed, 'a start that comes before the migration leaves the text for it')
    assert.deepEqual(result.migrated['chapterDates.12'], dates[12])
    assert.deepEqual(result.migrated['chapterDates.34'], ['2022-05-06'], 'dates stored under a work\'s key are kept')
    assert.equal('cache.chapterDates' in result.migrated, false)
    assert.deepEqual([result.again, result.removed], [[], []])
  })

  test('a collection\'s listing kept under its sidebar\'s number is refiled at its address, with what goes with its copy, and its two lists are one', async () => {
    const { LINK, SUBMIT, NUMBERED, ADDRESS, descriptor } = YULE
    const link = { id: 'l1nk', kind: 'works-filter', url: LINK, title: 'Collection: yuletide', type: 'collection', entity: 'yuletide' }
    const submit = { ...link, id: 'sub', url: SUBMIT, title: 'Yule' }
    const kept = storedLists({ [NUMBERED]: { scrapedAt: 1_000, blurbsHtml: [blurb(7)], descriptor } })
    const job = { cacheKey: NUMBERED, descriptor, steps: ['caching'], queue: ['7'], done: 0, total: 1, startedAt: 1_000, updatedAt: 1_000, errors: [], errorCount: 0 }
    const seed = {
      ...kept,
      'option.trackedLists': { ...TRACKED_LISTS, lists: [] },
      'option.savedLists': { v: 1, lists: { l1nk: link, sub: submit } },
      ...seedMisses({ [NUMBERED]: '1', 'read-works:me': '2' }),
      'siteExportJob': job,
    }

    const result = await page.evaluate(async (seed) => {
      await window.reset(seed)
      await window.Background.migrate()
      const migrated = await window.store()
      window.__writes.length = 0
      await window.Background.migrate()
      await window.Background.reconcileSavedLists()
      return { migrated, again: window.__writes.flatMap(write => Object.keys(write)) }
    }, seed)

    const { migrated } = result
    assert.deepEqual(listsIn(migrated), { [ADDRESS]: listsIn(kept)[NUMBERED] }, 'where the search view looks for it now')
    assert.deepEqual(missesIn(migrated), { [ADDRESS]: '1', 'read-works:me': '2' })
    assert.deepEqual(migrated.siteExportJob, { ...job, cacheKey: ADDRESS }, 'a stopped job on it stays on it')
    assert.deepEqual(migrated['option.savedLists'], { v: 1, lists: { sub: submit } }, 'one list, under the title the reader gave it')
    assert.deepEqual(result.again, [], 'a second run writes nothing')
  })

  describe('a collection\'s listing kept under its sidebar\'s number, with a stopped export job on its copy', () => {
    const { SUBMIT, NUMBERED, ADDRESS, descriptor, copy } = YULE
    const job = { cacheKey: NUMBERED, descriptor, steps: ['caching'], queue: ['7'], done: 0, total: 1, startedAt: 1_000, updatedAt: 1_000, errors: [], errorCount: 0 }
    const SEED = {
      ...seedLists({ [NUMBERED]: copy }),
      ...seedMisses({ [NUMBERED]: '1', 'read-works:me': '2' }),
      'option.trackedLists': { ...TRACKED_LISTS, lists: [] },
      'option.savedLists': { v: 1, lists: { sub: { id: 'sub', kind: 'works-filter', url: SUBMIT, title: 'Yule', type: 'collection', entity: 'yuletide' } } },
    }

    /**
     * The refile run over `SEED` with `before` as the job, the job becoming
     * `meanwhile` once the copy is at its address and before the job is next
     * touched: what a page working on the job writes while the lists move.
     * Handed back with what is stored afterwards: how many times the refile
     * itself wrote the job.
     */
    const refiledWhile = (before, meanwhile) => page.evaluate(async (seed, meanwhile, moved) => {
      await window.reset(seed)
      const local = window.browser.storage.local
      const { set } = local
      let jobWrites = 0
      local.set = async (items) => {
        jobWrites += 'siteExportJob' in items ? 1 : 0
        await set(items)
        if (moved in items)
          await set({ siteExportJob: meanwhile })
      }
      try {
        await window.Background.migrate()
      }
      finally {
        local.set = set
      }
      return { after: await window.store(), jobWrites }
    }, { ...SEED, siteExportJob: before }, meanwhile, `list.${ADDRESS}`)

    test('a job updated while the refile moves the lists keeps the update, and follows its copy', async () => {
      const updated = { ...job, queue: [], done: 1, updatedAt: 2_000 }
      const { after, jobWrites } = await refiledWhile(job, updated)
      assert.deepEqual(listsIn(after), { [ADDRESS]: copy })
      assert.deepEqual(after.siteExportJob, { ...updated, cacheKey: ADDRESS })
      assert.equal(jobWrites, 1)
    })

    test('a job put on another copy while the refile moves the lists is left as it is, unwritten', async () => {
      const other = { ...job, cacheKey: 'marked-for-later:me', startedAt: 2_000 }
      const { after, jobWrites } = await refiledWhile(job, other)
      assert.deepEqual(listsIn(after), { [ADDRESS]: copy })
      assert.deepEqual(after.siteExportJob, other)
      assert.equal(jobWrites, 0)
    })

    test('a job that names no copy is left as it is, unwritten, and the refile is made', async () => {
      const nameless = { ...job, cacheKey: 7 }
      const { after, jobWrites } = await refiledWhile(nameless, nameless)
      assert.deepEqual(listsIn(after), { [ADDRESS]: copy })
      assert.deepEqual(missesIn(after), { [ADDRESS]: '1', 'read-works:me': '2' })
      assert.deepEqual(after.siteExportJob, nameless)
      assert.equal(jobWrites, 0)
    })

    /**
     * Where the refile stops: the call it fails at, and what is stored by then.
     * `job` is the stopped export job on the copy, where there is one.
     */
    const STOPS = [
      { name: 'with its copy at the address and under the number still', job, call: 'remove', touching: `list.${NUMBERED}`, lists: [NUMBERED, ADDRESS], misses: [NUMBERED, 'read-works:me'] },
      { name: 'with its copy moved and what the copy failed to find not yet', call: 'set', touching: `listMisses.${ADDRESS}`, lists: [ADDRESS], misses: [NUMBERED, 'read-works:me'] },
      { name: 'with what the copy failed to find at the address and under the number still', job, call: 'remove', touching: `listMisses.${NUMBERED}`, lists: [ADDRESS], misses: [NUMBERED, ADDRESS, 'read-works:me'] },
      { name: 'with everything moved but a stopped export job on the copy', job, call: 'set', touching: 'siteExportJob', lists: [ADDRESS], misses: [ADDRESS, 'read-works:me'] },
    ]

    for (const stop of STOPS) {
      test(`a refile stopped part-way is finished by the next run: ${stop.name}`, async () => {
        const seed = stop.job ? { ...SEED, siteExportJob: stop.job } : SEED
        const result = await page.evaluate(async (seed, { call, touching }) => {
          await window.reset(seed)
          const local = window.browser.storage.local
          const made = local[call]
          const named = argument => (typeof argument === 'string' ? [argument] : Array.isArray(argument) ? argument : Object.keys(argument))
          local[call] = argument => (named(argument).includes(touching) ? Promise.reject(new Error('stopped')) : made(argument))
          let stopped = null
          try {
            await window.Background.migrate()
          }
          catch (error) {
            stopped = error.message
          }
          finally {
            local[call] = made
          }
          const between = await window.store()
          window.__writes.length = 0
          await window.Background.migrate()
          const finishing = window.__writes.flatMap(write => Object.keys(write))
          const after = await window.store()
          window.__writes.length = 0
          await window.Background.migrate()
          return { stopped, between, finishing, after, again: window.__writes.flatMap(write => Object.keys(write)), removed: window.__removals.flatMap(removal => removal.keys) }
        }, seed, stop)

        assert.equal(result.stopped, 'stopped')
        assert.deepEqual(Object.keys(listsIn(result.between)).sort(), [...stop.lists].sort(), 'what the stop left stored')
        assert.deepEqual(Object.keys(missesIn(result.between)).sort(), [...stop.misses].sort())
        assert.deepEqual(listsIn(result.after), { [ADDRESS]: copy })
        assert.deepEqual(missesIn(result.after), { [ADDRESS]: '1', 'read-works:me': '2' })
        assert.deepEqual(result.after.siteExportJob, stop.job && { ...job, cacheKey: ADDRESS }, 'a stopped job on the copy follows it')
        assert.equal(result.finishing.includes('siteExportJob'), !!stop.job, 'and no job is written where there is none')
        assert.deepEqual([result.again, result.removed], [[], []], 'and a run after that changes nothing')
      })
    }
  })
})

describe('the tracked lists’ read records, moved onto their copies', { skip }, () => {
  let page
  let close

  before(async () => {
    ({ page, close } = await loadModuleInPage('test/trackedLists/backgroundEntry.ts', 'Background', {
      prepare: blank => blank.evaluate(installMock, {}),
    }))
    await page.evaluate(() => {
      window.reset = async (seed = {}) => {
        await window.browser.storage.local.clear()
        await window.browser.storage.local.set(seed)
        window.__writes.length = 0
      }
      window.recordKeys = async () => Object.keys(await window.browser.storage.local.get(null)).filter(key => key.startsWith('trackedRead.') || key === 'cache.trackedReviewClaim').sort()
    })
  }, { timeout: 120000 })

  after(async () => close?.())

  /** A record of `entry` holding these short ids, all on one day, as an older build stored it. */
  const record = (entry, ...sids) => ({ v: 1, query: readQuery(entry), from: 20_010, through: 20_012, readAt: 1, rows: sids.map(sid => `${sid}.fdu`).join(',') })

  const SEED = {
    'option.trackedLists': { ...TRACKED_LISTS, lists: [HP] },
    'trackedRead.hp1': record(HP, 'a', 'b'),
    'trackedRead.gone': record({ ...HP, id: 'gone', url: '/tags/Gone/works' }, 'c'),
    'cache.trackedReviewClaim': { reviewedThrough: 0, listsSig: '', target: 0, by: 'someone', at: 1 },
  }

  test('the migration moves each tracked list\'s record onto its copy and removes every record; run again, it changes nothing', async () => {
    const result = await page.evaluate(async (seed) => {
      await window.reset(seed)
      await window.Background.migrate()
      const first = { keys: await window.recordKeys(), lists: window.__lists.all() }
      window.__writes.length = 0
      await window.Background.migrate()
      return { first, again: window.__writes.flatMap(write => Object.keys(write)) }
    }, SEED)
    assert.deepEqual(result.first.keys, [], 'every record goes, and the old claim')
    const copy = result.first.lists[copyKeyOf(HP)]
    assert.ok(copy, 'the tracked list\'s record became its copy')
    assert.deepEqual([copy.dated.from, copy.dated.through], [20_010, 20_012])
    assert.deepEqual(unpackRows(copy.dated.rows).map(row => row.sid), ['a', 'b'])
    assert.deepEqual(Object.keys(result.first.lists), [copyKeyOf(HP)], 'a list no longer tracked moves nothing')
    assert.deepEqual(result.again.filter(key => key.startsWith('trackedRead.') || holdsLists(key)), [], 'a second run writes nothing')
  })
})

describe('the background as it starts', { skip }, () => {
  test('moves the lists an older build kept in one value, with nothing asking it to', async () => {
    const lists = { 'marked-for-later:me': { v: 3, scrapedAt: 5_000, ids: '1,2,3' } }
    const { page, close } = await loadModuleInPage('src/background/background.ts', 'BackgroundEntry', {
      prepare: async (blank) => {
        await blank.evaluate(installMock, { 'cache.searchLists': lists, 'cache.searchMisses': { 'read-works:me': '2' } })
        // What the entry registers with as it loads and the page mock leaves
        // out, and the build id the builder defines.
        await blank.evaluate(() => {
          const event = { addListener() {}, removeListener() {}, hasListener: () => false }
          Object.assign(window.browser.runtime, { onInstalled: event, onStartup: event })
          window.process = { env: { BUILD_ID: 'test' } }
        })
      },
    })
    try {
      const store = () => page.evaluate(() => window.browser.storage.local.get(null))
      await until('the old values to go', async () => !('cache.searchLists' in await store()))
      const moved = await store()
      assert.deepEqual(listsIn(moved), lists)
      assert.deepEqual(missesIn(moved), { 'read-works:me': '2' })
      assert.equal('cache.searchMisses' in moved, false)
    }
    finally {
      await close()
    }
  })
})
