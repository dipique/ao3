import assert from 'node:assert/strict'
import { after, before, describe, test } from 'node:test'

import { NO_ARCHIVE_TAB, NO_READER } from '../../src/common/markedForLater.ts'
import { packOrderedIds, toShortId } from '../../src/common/workId.ts'
import { createDefaultMarks, packIds, setMark, unpackIds } from '../../src/common/workMarks.ts'
import { MAX_WAIT_MS, WAIT_BUDGET } from '../../src/content_script/archiveFetch.ts'
import { installMock, seedLists, storedList } from '../e2e/helpers.mjs'
import { installArchive } from '../siteExport/archiveRig.mjs'
import { loadModuleInPage, skipWithoutChrome } from '../siteExport/helpers.mjs'

/**
 * Retry Failed Removals: every work on the stored Marked for Later list that
 * carries a read mark is asked off the list on AO3 again, and each one AO3
 * takes off leaves the stored copy and the saved-work index. A work AO3
 * deleted is asked off by its history entry, and one whose entry isn't known
 * comes off this device alone.
 *
 * The pacing, the waits for a 429, the give-up after a run of failures and the
 * fallback through an open AO3 tab are the import's, and tested with it
 * ({@link file://./../siteExport/importChanges.test.mjs}); what is checked here
 * is what the retry asks for and what it writes.
 */

const skip = skipWithoutChrome

const AT = Date.UTC(2026, 11, 1, 12)
const APART = 2 * (WAIT_BUDGET.interactive + MAX_WAIT_MS)
const KEY = 'marked-for-later:reader'
/** The history entry of the deleted work AO3 can be asked about. */
const READING = '41742037436'

/**
 * The marks: 11 and 13 read, 14 read with a verdict, 15 only Ongoing (not
 * done with), 12 and 16 unmarked. 13 and 14 are works AO3 deleted, only 13
 * with its history entry known.
 */
function marks() {
  let table = createDefaultMarks()
  for (const [id, mark] of [['11', 'read'], ['13', 'read'], ['14', 'boring'], ['15', 'continue']])
    table = setMark(table, id, mark, true)
  return table
}

const LIST = ['11', '12', '13', '14', '15', '16']

/** A stored copy of the list holding the works `list`, read at `scrapedAt`. */
const copyOf = (list, scrapedAt = AT) => ({ v: 3, scrapedAt, ids: packOrderedIds(list) })

function seed({ user = 'reader', list = LIST, copies = { [KEY]: copyOf(list) } } = {}) {
  return {
    'option.user': { userId: user },
    'option.workMarks': { enabled: true, marks: marks() },
    'cache.markedForLater': { userId: 'reader', updatedAt: AT, ids: packIds(new Set(list)) },
    ...seedLists(copies),
    'cache.deletedWorks': {
      [toShortId('13')]: { at: AT, reading: READING },
      [toShortId('14')]: { at: AT },
    },
  }
}

describe('Retry Failed Removals', { skip }, () => {
  let page
  let close

  before(async () => {
    ({ page, close } = await loadModuleInPage('test/markForLater/retryRemovalsEntry.ts', 'RetryRemovals', {
      async prepare(blank) {
        await blank.evaluate(installMock, {})
        await blank.evaluate(installArchive)
      },
    }))
    await page.evaluate((start) => {
      window.__now = start
      window.RetryRemovals.useArchiveClock({
        now: () => window.__now,
        sleep: async (ms, signal) => {
          if (signal?.aborted)
            throw signal.reason
          window.__now += ms
        },
      })
    }, AT)
  }, { timeout: 120000 })

  after(async () => close?.())

  const reset = async ({ store = seed(), archive = 'ok', queue = [], stopOnMark = 0 } = {}) => {
    await page.evaluate(async (items, archiveState, apart) => {
      await window.browser.storage.local.clear()
      await window.browser.storage.local.set(items)
      window.__writes.length = 0
      window.__now += apart
      Object.assign(window.__archive, { fetches: [], sent: [], sentAt: [], marks: 0, tabs: [] }, archiveState)
    }, store, { archive, queue, stopOnMark }, APART)
  }

  const run = () => page.evaluate(() => {
    window.__progress = []
    window.__stop = new AbortController()
    return window.RetryRemovals.retryRemovals({
      signal: window.__stop.signal,
      onProgress: step => window.__progress.push(structuredClone(step)),
    })
  })

  /** The requests that asked AO3 to change the list: where each went and how. */
  const asked = () => page.evaluate(() => window.__archive.fetches
    .filter(entry => entry.method === 'POST')
    .map(entry => ({ path: new URL(entry.url).pathname, method: new URLSearchParams(entry.body).get('_method') })))

  const stored = key => page.evaluate(async k => (await window.browser.storage.local.get(k))[k], key)
  const copyIds = async (key = KEY) => (await storedList(page, key)).ids.split(',').map(sid => String(Number.parseInt(sid, 36)))
  const indexIds = async () => [...unpackIds((await stored('cache.markedForLater')).ids)].sort()

  test('asks each read work off AO3, a deleted one by its history entry, and lets each go here', async () => {
    await reset()
    const report = await run()

    assert.deepEqual(await asked(), [
      { path: '/works/11/mark_as_read', method: 'patch' },
      { path: `/users/reader/readings/${READING}`, method: 'delete' },
    ])
    assert.deepEqual(await copyIds(), ['12', '15', '16'], 'the unread and the Ongoing works stay')
    assert.deepEqual(await indexIds(), ['12', '15', '16'])
    assert.deepEqual(
      { total: report.total, removed: report.removed, local: report.local, failed: report.failed, held: report.held, stopped: report.stopped, rateLimited: report.rateLimited },
      { total: 3, removed: 2, local: 1, failed: [], held: 0, stopped: false, rateLimited: false },
    )
  })

  test('the copy is the one stored under the reader\'s name in any case, and of two such, the one read last', async () => {
    const EARLIER = 'marked-for-later:READER'
    const LATER = 'marked-for-later:Reader'
    await reset({ store: seed({ copies: { [EARLIER]: copyOf(LIST, AT - 60_000), [LATER]: copyOf(LIST) } }) })
    await run()

    assert.deepEqual(await copyIds(LATER), ['12', '15', '16'])
    assert.deepEqual(await copyIds(EARLIER), LIST, 'the other copy is as it was')
  })

  test('a work AO3 turns down stays on the copy and the index, and is reported', async () => {
    // Turned down where no open AO3 tab can make it instead.
    await reset({ queue: [404] })
    const report = await run()

    assert.deepEqual(report.failed, [{ workId: '11', reason: NO_ARCHIVE_TAB.none }])
    assert.equal(report.removed, 1)
    assert.deepEqual(await copyIds(), ['11', '12', '15', '16'])
    assert.deepEqual(await indexIds(), ['11', '12', '15', '16'])
  })

  test('Stop leaves the works not yet asked on the copy', async () => {
    await reset({ stopOnMark: 1 })
    const report = await run()

    assert.equal(report.stopped, true)
    assert.equal(report.removed, 1, 'the request already out is let finish')
    assert.equal(report.held, 1)
    assert.deepEqual(await copyIds(), ['12', '13', '15', '16'])
  })

  test('the page hears how far it has got', async () => {
    await reset()
    await run()
    const steps = await page.evaluate(() => window.__progress.map(step => [step.done, step.total]))
    assert.deepEqual(steps.at(0), [0, 2])
    assert.deepEqual(steps.at(-1), [2, 2])
  })

  test('with nothing to retry, AO3 is asked nothing and nothing is written', async () => {
    await reset({ store: seed({ list: ['12', '16'] }) })
    const report = await run()
    assert.equal(report.total, 0)
    assert.deepEqual(await asked(), [])
    assert.deepEqual(await page.evaluate(() => window.__writes), [])
  })

  test('without a known reader, nothing is asked', async () => {
    await reset({ store: seed({ user: '' }) })
    await assert.rejects(run(), { message: NO_READER })
    assert.deepEqual(await asked(), [])
  })
})
