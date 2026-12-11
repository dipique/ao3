import assert from 'node:assert/strict'
import { after, before, describe, test } from 'node:test'

import { ensureBuilt, findChrome, serveDist } from './helpers.mjs'
import { ARCHIVE, clickBoxAction, launch, openBox, persistentMock, rerun, storedOption, tagPage, visit } from './trackedPages.mjs'
import { archiveRoutes, blurbHtml, CLOCK_BASE, installClock, resetWorkIds, TODAY, works } from './trackedReview.mjs'

const chromePath = findChrome()
const skip = chromePath ? false : 'Chrome not found (set CHROME_PATH to a Chrome/Chromium binary)'

const TAG = 'garden parties'
const TAG_PATH = '/tags/garden%20parties'

resetWorkIds(8100)
/** Kudos as a share of hits, and a "Fluff" tag the rules highlight for a score of 3. */
const [WELL_LIKED_FLUFF, FLUFF, WELL_LIKED, PLAIN] = works([
  [TODAY, 1, 0, { kudos: 30, hits: 100, tags: ['Fluff'] }],
  [TODAY, 1, 0, { kudos: 5, hits: 100, tags: ['Fluff'] }],
  [TODAY, 1, 0, { kudos: 30, hits: 100 }],
  [TODAY, 1, 0, { kudos: 1, hits: 100 }],
])
const TAG_WORKS = [WELL_LIKED_FLUFF, FLUFF, WELL_LIKED, PLAIN]

const SEED = {
  'option.trackedLists': { enabled: true, target: 40, reviewedThrough: 0, lists: [] },
  'cache.markedForLater': { userId: 'me', updatedAt: CLOCK_BASE, ids: '' },
  'option.rules': {
    enabled: true,
    colors: {},
    filters: [{ target: 'tag', value: 'Fluff', matcher: 'exact', behavior: 'highlight', priority: 2 }],
  },
}

/**
 * The search view's kudos % and score boxes: what they're set to narrows the
 * works shown, and tracking the search keeps both ranges with the list.
 */
describe('search view: kudos % and score ranges', { skip }, () => {
  let server
  let browser
  let tab

  before(async () => {
    ensureBuilt()
    server = await serveDist()
    browser = await launch(chromePath)
    tab = await browser.newPage()
    await tab.setViewport({ width: 1280, height: 900 })
    await tab.setRequestInterception(true)
    const archive = archiveRoutes({ fixtures: [{ key: TAG, layout: 'search', works: TAG_WORKS }], user: 'me', fetched: [] })
    tab.on('request', (req) => {
      const url = new URL(req.url())
      if (url.origin !== ARCHIVE || url.pathname !== TAG_PATH)
        return archive(req)
      const body = tagPage(TAG, 'Additional Tags', TAG_WORKS.map(work => blurbHtml(work)))
      void req.respond({ status: 200, contentType: 'text/html; charset=utf-8', body }).catch(() => {})
    })
    await tab.evaluateOnNewDocument(installClock, CLOCK_BASE)
    await tab.evaluateOnNewDocument(persistentMock(SEED))
  }, { timeout: 180000 })

  after(async () => {
    await browser?.close()
    await server?.close()
  })

  const shownIds = () => tab.evaluate(() => [...document.querySelectorAll('.AO3E--search-view--results > li.blurb:not(.AO3E--search-view--hidden)')]
    .map(li => li.id.replace('work_', ''))
    .sort())

  /** Type into one of a range's boxes, as the reader does. */
  const type = (range, bound, value) => tab.$eval(`input[data-ao3e-range="${range}"][data-ao3e-bound="${bound}"]`, (input, text) => {
    input.value = text
    input.dispatchEvent(new Event('input', { bubbles: true }))
  }, value)

  const shows = async (...expected) => {
    const want = JSON.stringify(expected.map(work => work.id).sort())
    await tab.waitForFunction(ids => JSON.stringify([...document.querySelectorAll('.AO3E--search-view--results > li.blurb:not(.AO3E--search-view--hidden)')]
      .map(li => li.id.replace('work_', '')).sort()) === ids, {}, want)
    assert.deepEqual(await shownIds(), JSON.parse(want))
  }

  test('the boxes narrow the works shown, and tracking keeps both ranges', async () => {
    await visit(tab, `${ARCHIVE}${TAG_PATH}`)
    await tab.click('.AO3E--search-tag-works--link')
    await tab.waitForSelector('.AO3E--search-view--row')
    await shows(...TAG_WORKS)

    await type('kudosPct', 'min', '12.25')
    await shows(WELL_LIKED_FLUFF, WELL_LIKED)

    await type('score', 'max', '0')
    await shows(WELL_LIKED)

    await openBox(tab)
    await rerun(tab, () => clickBoxAction(tab, 'track'))
    const [list] = (await storedOption(tab))?.lists ?? []
    assert.deepEqual(list.filter, { kudosPct: [12.25, null], score: [null, 0] })
  })
})
