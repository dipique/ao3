import assert from 'node:assert/strict'
import { after, before, describe, test } from 'node:test'

import { ensureBuilt, findChrome, storedListIds, storedLists, until } from './helpers.mjs'
import { ARCHIVE, blurb, launch, listingPage, openTab, stored, visit } from './trackedPages.mjs'

const chromePath = findChrome()
const skip = chromePath ? false : 'Chrome not found (set CHROME_PATH to a Chrome/Chromium binary)'

const LISTING = `${ARCHIVE}/tags/Bees/works`
const KEY = 'works-filter:/tags/Bees/works'
const BUTTON = '.AO3E--search-filtered-listing--button'
const RESULTS = '.AO3E--search-view--results > li.blurb'
const DAY = 24 * 60 * 60_000
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

/** The UTC day of `ms` as a blurb prints it. */
function printed(ms) {
  const d = new Date(ms)
  return `${String(d.getUTCDate()).padStart(2, '0')} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`
}

/** A blurb dated `at`. */
const dated = (id, at) => blurb(id).replace('14 Sep 2026', printed(at))

const now = Date.now()
/** The listing, by date updated: two works updated today, then older and older. */
const LIVE = [
  ['101', now],
  ['102', now],
  ['103', now - 3 * DAY],
  ['104', now - 4 * DAY],
  ['105', now - 5 * DAY],
  ['106', now - 6 * DAY],
  ['107', now - 7 * DAY],
  ['108', now - 8 * DAY],
]
const PER_PAGE = 2
const PAGES = LIVE.length / PER_PAGE

function route(url) {
  if (url.pathname !== '/tags/Bees/works')
    return null
  const page = Number(url.searchParams.get('page') ?? 1)
  const blurbs = LIVE.slice((page - 1) * PER_PAGE, page * PER_PAGE).map(([id, at]) => dated(id, at))
  return listingPage(url, { tagId: 'Bees', blurbs, subnav: true, pages: PAGES, total: LIVE.length })
}

/** A copy of `ids` caught up two hours ago: past the default interval of none, so every open refreshes it. */
function keptCopy(ids) {
  const byId = new Map(LIVE)
  const descriptor = { sourceId: 'works-filter', label: 'Kept', listUrl: LISTING }
  return {
    'option.searchFilteredListing': true,
    ...storedLists({ [KEY]: { scrapedAt: now - 2 * 60 * 60_000, blurbsHtml: ids.map(id => dated(id, byId.get(id))), descriptor } }),
  }
}

/** The pages of the listing asked for. */
const pagesAsked = requests => requests.filter(url => new URL(url).searchParams.has('page')).map(url => Number(new URL(url).searchParams.get('page')))

/**
 * A listing sorted by date updated reads back only as far as its copy last
 * caught up, and its first page is the page the reader is on. Its blurbs'
 * dates only roughly follow that order, so a refresh that read back only so
 * far is checked against the listing's count, and reads the rest when they
 * disagree.
 */
describe('a filtered listing refreshing only what changed', { skip }, () => {
  let browser

  before(async () => {
    ensureBuilt()
    browser = await launch(chromePath)
  }, { timeout: 180000 })

  after(async () => {
    await browser?.close()
  })

  const open = async (seed) => {
    const requests = []
    const tab = await openTab(browser, { seed, route, requests })
    await visit(tab, LISTING)
    await tab.click(BUTTON)
    await tab.waitForFunction(selector => document.querySelectorAll(selector).length > 0, {}, RESULTS)
    return { tab, requests }
  }

  const caughtUp = async tab => (await stored(tab, 'cache.searchLists'))?.[KEY]?.caughtUpAt ?? 0

  test('reads from the page it is on to the first page wholly older than the copy, and keeps the stored works after them', async () => {
    const { tab, requests } = await open(keptCopy(['103', '104', '105', '106', '107', '108']))
    try {
      await until('the refresh to be stored', async () => await caughtUp(tab) > now)
      assert.deepEqual(pagesAsked(requests), [2], 'page 1 is the page on screen, and page 2 reaches back')
      assert.deepEqual(storedListIds((await stored(tab, 'cache.searchLists'))[KEY]), LIVE.map(([id]) => id))
    }
    finally {
      await tab.close()
    }
  })

  test('reads the rest when the works it would hold don\'t come to the listing\'s count', async () => {
    // A work the copy never had, dated where the read stopped short of it.
    const { tab, requests } = await open(keptCopy(['103', '104', '105', '107', '108']))
    try {
      await until('the refresh to be stored', async () => await caughtUp(tab) > now)
      assert.deepEqual(pagesAsked(requests), [2, 3, 4])
      assert.deepEqual(storedListIds((await stored(tab, 'cache.searchLists'))[KEY]), LIVE.map(([id]) => id))
    }
    finally {
      await tab.close()
    }
  })
})
