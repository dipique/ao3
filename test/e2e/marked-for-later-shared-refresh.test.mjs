import assert from 'node:assert/strict'
import { after, before, describe, test } from 'node:test'

import { claimRefresh, REFRESH_CLAIM_TTL_MS } from '../../src/content_script/searchView/listRefresh.ts'
import { distinctNow, ensureBuilt, findChrome, storedList, storeList, until } from './helpers.mjs'
import { archiveTab, KEY, liveTitles, loadToRead, openToRead, PER_PAGE, RETRY_AFTER, runToRead, shownTitles, showsProgress, storedClaim, storedSeed, toReadPage, updatingNote, updatingStop, waitsOutRefusal } from './markedForLater.mjs'
import { launch, linkWrites, settled } from './trackedPages.mjs'

const chromePath = findChrome()
const skip = chromePath ? false : 'Chrome not found (set CHROME_PATH to a Chrome/Chromium binary)'

/** The titles of the works the list stored in `tab` holds, in its order, as their stored blurbs have them. */
async function storedTitles(tab) {
  const sids = (await storedList(tab, KEY)).ids.split(',')
  return tab.evaluate(async (sids) => {
    const held = await window.browser.storage.local.get(sids.map(sid => `blurb.${sid}`))
    return sids.map(sid => new DOMParser().parseFromString(held[`blurb.${sid}`]?.html ?? '', 'text/html').querySelector('h4.heading a')?.textContent?.trim())
  }, sids)
}

/**
 * The reader's Marked for Later list open in two tabs, which share one store as
 * a browser's tabs do. A stored list is refreshed by one page at a time: the
 * other tab follows that refresh — its progress, its pauses, its result — asks
 * AO3 for nothing itself, and can stop it.
 */
describe('Marked for Later: two tabs share one refresh', { skip }, () => {
  let browser

  before(async () => {
    ensureBuilt()
    browser = await launch(chromePath)
  }, { timeout: 180000 })

  after(async () => {
    await browser?.close()
  })

  /**
   * Two linked tabs, each with the to-read page loaded and the content script
   * not yet run on it (`runToRead`), so both see every write from here on.
   * Page 2 of the list is held back from tab A while `holding`, or refused
   * while `refusing`; `titles` is what the live list's works are called.
   */
  const pair = async (seed = storedSeed()) => {
    const archive = { titles: 'Live', holding: false, refusing: false, held: [], asked: { a: [], b: [] } }
    const answer = name => (url) => {
      const page = Number(url.searchParams.get('page') ?? 1)
      const body = toReadPage(page, archive.titles)
      if (name === 'a' && page === 2 && url.searchParams.has('page')) {
        if (archive.refusing)
          return { status: 429, headers: { 'Retry-After': String(RETRY_AFTER) }, body: 'Retry later' }
        if (archive.holding)
          return new Promise(resolve => archive.held.push(() => resolve(body)))
      }
      return body
    }
    const a = await archiveTab(browser, seed, answer('a'), archive.asked.a)
    const b = await archiveTab(browser, seed, answer('b'), archive.asked.b)
    // No two reads of either tab's clock agree: a date a tab keeps for the list
    // it stored is the stored date only by being the very one stored.
    await a.evaluateOnNewDocument(distinctNow)
    await b.evaluateOnNewDocument(distinctNow)
    await loadToRead(a)
    await loadToRead(b)
    await linkWrites([a, b])
    const release = () => {
      archive.holding = false
      for (const go of archive.held.splice(0))
        go()
    }
    return { a, b, archive, release }
  }

  test('a refresh in one tab shows in the other, which follows it rather than asking AO3 itself', async () => {
    const { a, b, archive, release } = await pair()
    try {
      archive.holding = true
      await runToRead(a)
      await until('tab A to be refreshing', async () => showsProgress(await updatingNote(a)))

      await runToRead(b)
      await until('tab B to show tab A’s refresh', async () => showsProgress(await updatingNote(b)))
      assert.ok(await updatingStop(b), 'with a Stop')
      assert.deepEqual(await shownTitles(b), ['Stored work 1', 'Stored work 2'], 'over the stored copy')

      release()
      await until('tab B to show the list tab A stored', async () =>
        JSON.stringify(await shownTitles(b)) === JSON.stringify(liveTitles()))
      await until('tab B’s note to go', async () => await updatingNote(b) === null)
      assert.deepEqual(archive.asked.b, [], 'tab B asked AO3 for no page of the list')
      assert.equal((await storedClaim(b))?.outcome, 'written')
    }
    finally {
      await a.close()
      await b.close()
    }
  })

  test('Stop in the other tab stops the refresh, while it sits out a pause too, and the page it had read again is kept over the works stored', async () => {
    const { a, b, archive } = await pair()
    try {
      await runToRead(a)
      await until('tab A’s first refresh to land', async () => JSON.stringify(await shownTitles(a)) === JSON.stringify(liveTitles()))
      const { scrapedAt } = await storedList(a, KEY)
      await runToRead(b)

      // Refreshed again, by the button, into a list AO3 refuses part of.
      archive.titles = 'Newer'
      archive.refusing = true
      await a.$eval('.AO3E--search-view--refresh', button => button.click())
      await until('tab B to show the pause, counting down', async () => waitsOutRefusal(await updatingNote(b)))
      const first = await updatingNote(b)
      await until('it counts down', async () => waitsOutRefusal(await updatingNote(b)) && await updatingNote(b) !== first)

      await (await updatingStop(b)).evaluate(button => button.click())
      await until('tab A to stop', async () => await updatingNote(a) === null)
      await until('and tab B with it', async () => await updatingNote(b) === null)
      assert.equal((await storedClaim(a))?.outcome, 'cancelled')
      const kept = [...liveTitles('Newer').slice(0, PER_PAGE), ...liveTitles().slice(PER_PAGE)]
      assert.deepEqual(await shownTitles(a), kept, 'tab A shows the page it read again, then the works it had')
      assert.deepEqual(await storedTitles(a), kept, 'which is what is stored')
      assert.equal((await storedList(a, KEY)).scrapedAt, scrapedAt, 'dated as the copy it was read over')
      assert.deepEqual(archive.asked.b, [])
    }
    finally {
      await a.close()
      await b.close()
    }
  })

  test('a list its tab read for the first time, refreshed and stopped on the way, keeps the page read again too', async () => {
    const { a, b, archive, release } = await pair({ 'option.searchMarkedForLater': true })
    try {
      // The view goes up with the first page while the second is held back.
      archive.holding = true
      await runToRead(a)
      release()
      await until('tab A’s first read to be whole', async () => JSON.stringify(await shownTitles(a)) === JSON.stringify(liveTitles()))
      await until('and stored', async () => (await storedList(a, KEY)) !== null)

      archive.titles = 'Newer'
      archive.refusing = true
      await a.$eval('.AO3E--search-view--refresh', button => button.click())
      await until('tab A to sit out the pause', async () => waitsOutRefusal(await updatingNote(a)))
      await (await updatingStop(a)).evaluate(button => button.click())
      await until('tab A to stop', async () => await updatingNote(a) === null)

      const kept = [...liveTitles('Newer').slice(0, PER_PAGE), ...liveTitles().slice(PER_PAGE)]
      assert.deepEqual(await shownTitles(a), kept)
      assert.deepEqual(await storedTitles(a), kept)
    }
    finally {
      await a.close()
      await b.close()
    }
  })

  test('a page read again is not kept over a copy stored since the refresh began', async () => {
    const { a, b, archive } = await pair()
    try {
      await runToRead(a)
      await until('tab A’s first refresh to land', async () => JSON.stringify(await shownTitles(a)) === JSON.stringify(liveTitles()))

      archive.titles = 'Newer'
      archive.refusing = true
      await a.$eval('.AO3E--search-view--refresh', button => button.click())
      await until('tab A to sit out the pause', async () => waitsOutRefusal(await updatingNote(a)))

      // Another read stores the list meanwhile.
      const stored = await storedList(a, KEY)
      const since = { ...stored, scrapedAt: stored.scrapedAt + 60_000 }
      await storeList(a, KEY, since)

      await (await updatingStop(a)).evaluate(button => button.click())
      await until('tab A to stop', async () => await updatingNote(a) === null)
      assert.deepEqual(await storedList(a, KEY), since, 'the copy stored since stands')
      assert.deepEqual(await storedTitles(a), liveTitles(), 'with the works it held')
    }
    finally {
      await a.close()
      await b.close()
    }
  })

  test('Stop in the tab running it stops it for both', async () => {
    const { a, b, archive, release } = await pair()
    try {
      archive.holding = true
      await runToRead(a)
      await until('tab A to be refreshing', async () => await updatingNote(a) !== null)
      await runToRead(b)
      await until('tab B to follow it', async () => await updatingNote(b) !== null)

      await (await updatingStop(a)).evaluate(button => button.click())
      await until('tab B’s note to go', async () => await updatingNote(b) === null)
      assert.equal((await storedClaim(b))?.outcome, 'cancelled')
      release()
      assert.deepEqual(await shownTitles(b), ['Stored work 1', 'Stored work 2'], 'and the stored copy stands')
      assert.deepEqual(archive.asked.b, [], 'tab B did not take a cancelled refresh over')
    }
    finally {
      await a.close()
      await b.close()
    }
  })

  test('a refresh its tab dropped is taken over by the tab waiting on it', async () => {
    const { a, b, archive, release } = await pair()
    try {
      archive.holding = true
      await runToRead(a)
      await until('tab A to be refreshing', async () => await updatingNote(a) !== null)
      await runToRead(b)
      await until('tab B to follow it', async () => await updatingNote(b) !== null)

      // The view switched off in tab A alone: the re-run takes its view down
      // mid-refresh and nothing puts it back, so the refresh stops with it.
      // In front, for the frames the wait for its re-run checks on.
      await a.bringToFront()
      const runs = await a.evaluate(() => Number(document.documentElement.dataset.ao3eRuns ?? 0))
      await a.evaluate(() => window.__relayed({ 'option.searchMarkedForLater': false }))
      await settled(a, runs)

      await until('tab B to refresh the list itself', async () =>
        JSON.stringify(await shownTitles(b)) === JSON.stringify(liveTitles()))
      assert.deepEqual([...new Set(archive.asked.b)].sort(), [2, 3], 'reading every page of it but page 1, the page on screen')
      release()
    }
    finally {
      await a.close()
      await b.close()
    }
  })

  test('a claim left unrenewed is a tab that went away, and holds nobody', async () => {
    const asked = []
    const tab = await archiveTab(browser, storedSeed(undefined, {
      [`listRefresh.${KEY}`]: claimRefresh('gone', 'page', Date.now() - REFRESH_CLAIM_TTL_MS - 1),
    }), url => toReadPage(Number(url.searchParams.get('page') ?? 1)), asked)
    try {
      await openToRead(tab)
      await until('the list to be refreshed here', async () =>
        JSON.stringify(await shownTitles(tab)) === JSON.stringify(liveTitles()))
      assert.deepEqual([...new Set(asked)].sort(), [2, 3], 'every page but page 1, the page on screen')
    }
    finally {
      await tab.close()
    }
  })
})
