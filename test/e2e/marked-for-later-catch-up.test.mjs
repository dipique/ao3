import assert from 'node:assert/strict'
import { after, before, describe, test } from 'node:test'

import { ensureBuilt, findChrome, storedListIds, storedLists, until } from './helpers.mjs'
import { archiveTab, DESCRIPTOR, HOUR, KEY, loadToRead, runToRead, shownTitles, storedClaim, updatingNote, updatingStop } from './markedForLater.mjs'
import { launch } from './trackedPages.mjs'

const chromePath = findChrome()
const skip = chromePath ? false : 'Chrome not found (set CHROME_PATH to a Chrome/Chromium binary)'

const DAY = 24 * HOUR
const PAGES = 4
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

/** The UTC day of `ms` as a readings page prints it: "29 Nov 2026". */
function printed(ms) {
  const d = new Date(ms)
  return `${String(d.getUTCDate()).padStart(2, '0')} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`
}

/** A work's readings block: the day it was last visited. */
function visitedBlock(visited) {
  return `<div class="user module group"><h4 class="viewed heading"><span>Last visited:</span> ${printed(visited)} (Latest version.) Visited once (Marked for Later.)</h4></div>`
}

/** A to-read blurb, last visited at `visited`, or with no readings block at all. */
function blurb(id, title, visited) {
  return `<li class="reading work blurb group" id="work_${id}">
    <div class="header module"><h4 class="heading"><a href="/works/${id}">${title}</a>
      by <a rel="author" href="/users/someone/pseuds/someone">someone</a></h4></div>
    <dl class="stats"><dt class="words">Words:</dt><dd class="words">1,000</dd>
      <dt class="chapters">Chapters:</dt><dd class="chapters">1/1</dd></dl>
    ${visited === undefined ? '' : visitedBlock(visited)}
  </li>`
}

/** Page `page` of a to-read list of `works` (`[id, title, visited]`), two to a page, newest visit first. */
function page(works, n) {
  const listed = works.slice((n - 1) * 2, n * 2).map(([id, title, visited]) => blurb(id, title, visited)).join('')
  const pages = Array.from({ length: Math.ceil(works.length / 2) }, (_, i) => i + 1)
    .map(i => (i === n ? `<li><span class="current">${i}</span></li>` : `<li><a href="?show=to-read&page=${i}">${i}</a></li>`))
    .join('')
  return `<!doctype html><html><head><meta charset="utf-8"><title>Marked for Later</title></head>
<body class="logged-in">
  <div id="header"><a href="/users/me/preferences">Preferences</a></div>
  <div id="main" class="readings-index dashboard region">
    <h2 class="heading">Marked for Later</h2>
    <ul class="navigation actions" role="navigation">
      <li><a href="/users/me/readings">History</a></li>
      <li><span class="current">Marked for Later</span></li>
    </ul>
    <ol class="reading work index group">${listed}</ol>
    <ol role="navigation" class="pagination actions">${pages}</ol>
  </div>
</body></html>`
}

/** The extension's storage with the list stored at `scrapedAt`: `works` as `[id, title, visited]`, each keeping its readings block. */
function seedWith(scrapedAt, works) {
  const items = storedLists({ [KEY]: { scrapedAt, blurbsHtml: works.map(([id, title]) => blurb(id, title)), descriptor: DESCRIPTOR } })
  const ctx = Object.fromEntries(works.filter(([, , visited]) => visited !== undefined)
    .map(([id, , visited]) => [Number(id).toString(36), visitedBlock(visited)]))
  if (Object.keys(ctx).length)
    items['cache.searchLists'][KEY].ctx = ctx
  return { 'option.searchMarkedForLater': true, ...items }
}

/** The list as the tab's storage holds it now. */
const storedList = tab => tab.evaluate(async key => (await window.browser.storage.local.get('cache.searchLists'))['cache.searchLists']?.[key] ?? null, KEY)

/**
 * Marked for Later runs from the work last visited, and saving a work counts
 * as a visit. So an automatic refresh reads back only to the day before the
 * list last caught up, and merges what it read into the stored works; the
 * reader's Refresh reads the whole list. And a refresh stopped part-way keeps
 * what it read.
 */
describe('Marked for Later: refreshing only what changed', { skip }, () => {
  let browser

  before(async () => {
    ensureBuilt()
    browser = await launch(chromePath)
  }, { timeout: 180000 })

  after(async () => {
    await browser?.close()
  })

  const now = Date.now()
  /** A day older than the one-day interval, so an open refreshes it. */
  const storedAt = now - DAY - HOUR
  /** The day before the stored copy caught up: the last day an automatic refresh reads. */
  const lastDay = storedAt - DAY

  /** The live list: two works visited since, then the day before the copy caught up, then older. */
  const live = [
    ['1', 'Live work 1', now],
    ['2', 'Live work 2', now],
    ['3', 'Live work 3', lastDay],
    ['4', 'Live work 4', lastDay - DAY],
    ['5', 'Live work 5', lastDay - 2 * DAY],
    ['6', 'Live work 6', lastDay - 3 * DAY],
    ['7', 'Live work 7', lastDay - 4 * DAY],
    ['8', 'Live work 8', lastDay - 5 * DAY],
  ]

  const open = async (seed, answer = url => page(live, Number(url.searchParams.get('page') ?? 1))) => {
    const asked = []
    const tab = await archiveTab(browser, seed, answer, asked)
    await loadToRead(tab)
    await runToRead(tab)
    return { tab, asked }
  }

  test('an automatic refresh reads back to the day before the list last caught up, and merges in what it read', async () => {
    const { tab, asked } = await open(seedWith(storedAt, [
      ['3', 'Stored work 3', lastDay - 3 * DAY],
      // Visited on the copy's last day, and not on the pages read: off the list since.
      ['51', 'Stored work 51', storedAt],
      // Visited before then: the refresh didn't reach it, so it stays.
      ['50', 'Stored work 50', lastDay - 2 * DAY],
    ]))
    try {
      await until('the refresh to be stored', async () => ((await storedList(tab))?.caughtUpAt ?? 0) > storedAt)
      assert.deepEqual(asked, [2], 'page 1 is the page on screen, and page 2 reaches back past the day')
      const list = await storedList(tab)
      assert.deepEqual(storedListIds(list), ['1', '2', '3', '4', '50'])
      assert.ok(now - 60_000 < list.caughtUpAt, 'caught up now')
      const index = await tab.evaluate(async () => (await window.browser.storage.local.get('cache.markedForLater'))['cache.markedForLater'])
      assert.ok(now - 60_000 < index.caughtUpAt, 'and so is the saved-work index written from it')
      await until('the view to show it', async () => (await shownTitles(tab)).includes('Live work 1'))
    }
    finally {
      await tab.close()
    }
  })

  test('the Refresh button reads the whole list', async () => {
    const { tab, asked } = await open(seedWith(now - 2 * HOUR, live.map(([id, title, visited]) => [id, title.replace('Live', 'Stored'), visited])))
    try {
      assert.deepEqual(asked, [], 'a fresh copy is shown as it is')
      await tab.$eval('.AO3E--search-view--refresh', button => button.click())
      await until('every page to be read', () => asked.length >= PAGES)
      assert.deepEqual([...asked].sort(), [1, 2, 3, 4])
    }
    finally {
      await tab.close()
    }
  })

  test('a refresh stopped part-way keeps the pages it read, in front of the stored works', async () => {
    let release
    const held = new Promise((resolve) => {
      release = resolve
    })
    // Works with no readings block: nothing to stop by, so the whole list is read.
    const unvisited = live.map(([id, title]) => [id, title])
    const answer = (url) => {
      const n = Number(url.searchParams.get('page') ?? 1)
      const body = page(unvisited, n)
      return n === 3 && url.searchParams.has('page') ? held.then(() => body) : body
    }
    const { tab } = await open(seedWith(storedAt, [['90', 'Stored work 90'], ['91', 'Stored work 91']]), answer)
    try {
      // Pages 1 and 2 have landed — and page 4, read alongside them or not —
      // and page 3 is held back.
      await until('pages 1 and 2 to land', async () => /\b[23]\b\D+\b4\b/.test(await updatingNote(tab) ?? ''))
      await until('the Stop button', async () => !!(await updatingStop(tab)))
      await (await updatingStop(tab)).evaluate(button => button.click())
      await until('the refresh to stop', async () => await updatingNote(tab) === null)
      release()
      assert.equal((await storedClaim(tab))?.outcome, 'cancelled')
      const list = await storedList(tab)
      assert.deepEqual(storedListIds(list), ['1', '2', '3', '4', '90', '91'], 'what it read is stored, none of the stored works taken off')
      assert.equal(list.scrapedAt, storedAt, 'dated as the copy it was read over')
      assert.deepEqual(await shownTitles(tab), ['Live work 1', 'Live work 2', 'Live work 3', 'Live work 4', 'Stored work 90', 'Stored work 91'], 'and the view keeps showing it')
    }
    finally {
      release()
      await tab.close()
    }
  })
})
