import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { after, before, describe, test } from 'node:test'

import { copyKeyOf } from '../../src/common/listLinks.ts'
import { DIST, ensureBuilt, findChrome, installMock, launch, removeStoredList, storedList, storedListIds, until } from './helpers.mjs'
import { settled } from './trackedPages.mjs'
import { archiveRoutes, CLOCK_BASE, installClock, listing, resetWorkIds, reviewDrawn, TODAY, trackedOption, works } from './trackedReview.mjs'

const chromePath = findChrome()
const skip = chromePath ? false : 'Chrome not found (set CHROME_PATH to a Chrome/Chromium binary)'

const REVIEW_URL = 'https://archiveofourown.org/users/me/readings#ao3e-tracked'
const WINDOW_KEY = 'tracked-review'

/**
 * The review's window is made of the tracked lists' copies, and follows them
 * while it is up: a copy removed, here or from any other page, is a change to
 * one like any write of it.
 */
describe('tracked review: a tracked list’s copy removed while the review is up', { skip }, () => {
  let browser

  before(async () => {
    ensureBuilt()
    browser = await launch(chromePath)
  }, { timeout: 180000 })

  after(async () => {
    await browser?.close()
  })

  test('the stored window lets go of the works only that copy held', async () => {
    resetWorkIds(8600)
    const since = TODAY - 3
    const solo = listing('solo', works([[since, 4]]), { entry: { alias: 'Solo', since } })
    const tab = await browser.newPage()
    try {
      await tab.setRequestInterception(true)
      tab.on('request', archiveRoutes({ fixtures: [solo] }))
      await tab.evaluateOnNewDocument(installClock, CLOCK_BASE)
      await tab.evaluateOnNewDocument(installMock, {
        'option.searchReadWorks': false,
        'option.trackedLists': trackedOption([solo], { target: 2, reviewedThrough: since - 1 }),
      })
      await tab.goto(REVIEW_URL, { waitUntil: 'domcontentloaded' })
      await tab.addStyleTag({ content: await readFile(join(DIST, 'content_script', 'content_script.css'), 'utf8') })
      await tab.addScriptTag({ content: await readFile(join(DIST, 'content_script', 'content_script.js'), 'utf8') })
      await settled(tab)
      await reviewDrawn(tab)
      const windowIds = async () => storedListIds(await storedList(tab, WINDOW_KEY))
      assert.equal((await windowIds()).length, 4, 'the window holds the works of the copy')

      await removeStoredList(tab, copyKeyOf(solo.entry))
      await until('the stored window to follow the copy removed', async () => (await windowIds()).length === 0)
    }
    finally {
      await tab.close()
    }
  })
})
