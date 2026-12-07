import assert from 'node:assert/strict'
import { after, before, describe, test } from 'node:test'

import { ensureBuilt, findChrome, storedList, storedListIds, until } from './helpers.mjs'
import { archiveTab, KEY, liveTitles, openToRead, shownTitles, storedClaim, storedSeed, toReadPage } from './markedForLater.mjs'
import { launch, rerun } from './trackedPages.mjs'

const chromePath = findChrome()
const skip = chromePath ? false : 'Chrome not found (set CHROME_PATH to a Chrome/Chromium binary)'

const workMarks = readIds => ({
  enabled: true,
  marks: {
    read: { icon: 'read', label: 'Read', color: '#6b7280', hideSearchResult: false, items: readIds, order: 0 },
    saved: { icon: 'saved', label: 'Marked for later', color: '#2f8f4e', order: 1 },
  },
})

/**
 * A refresh of the Marked for Later list running behind its view carries on
 * through a run of the page, and lands in storage: through a mark, which the
 * view shows in place, and through a change the view reads, which draws it
 * again in place.
 */
describe('Marked for Later: a refresh outlives a re-run', { skip }, () => {
  let browser

  before(async () => {
    ensureBuilt()
    browser = await launch(chromePath)
  }, { timeout: 180000 })

  after(async () => {
    await browser?.close()
  })

  /**
   * Hold the refresh at page 2, make `change` while it waits, let it go, and
   * say what it stored and the view shows.
   */
  async function refreshThrough(change, wanted) {
    const held = []
    let holding = true
    const answer = (url) => {
      const page = Number(url.searchParams.get('page') ?? 1)
      const body = toReadPage(page)
      if (holding && page === 2 && url.searchParams.has('page'))
        return new Promise(resolve => held.push(() => resolve(body)))
      return body
    }
    const tab = await archiveTab(browser, storedSeed(undefined, { 'option.workMarks': workMarks('') }), answer)
    try {
      await openToRead(tab)
      await until('the refresh to be held at page 2', () => held.length > 0)
      await until('page 1 to be on screen', async () => JSON.stringify(await shownTitles(tab)) === JSON.stringify(liveTitles().slice(0, 2)))

      await rerun(tab, () => tab.evaluate(change => browser.storage.local.set(change), change))
      holding = false
      for (const go of held.splice(0))
        go()

      await until('the refresh to end', async () => (await storedClaim(tab))?.outcome)
      assert.equal((await storedClaim(tab)).outcome, 'written', 'the refresh ran to the end')
      const list = await storedList(tab, KEY)
      assert.deepEqual(storedListIds(list), wanted.map(String), 'the refreshed list is stored')
      await until('the view to show the refreshed list', async () =>
        JSON.stringify(await shownTitles(tab)) === JSON.stringify(liveTitles().filter((_, i) => wanted.includes(i + 1))))
    }
    finally {
      await tab.close()
    }
  }

  test('a work marked read while the list refreshes leaves the refresh to finish', async () => {
    // What the work menu's "Mark as read" writes.
    await refreshThrough({ 'option.workMarks': workMarks('1') }, [2, 3, 4, 5, 6])
  })

  test('a change the view reads, made while the list refreshes, leaves the refresh to finish', async () => {
    await refreshThrough({ 'option.searchPerPage': 25 }, [1, 2, 3, 4, 5, 6])
  })
})
