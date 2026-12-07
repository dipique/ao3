import assert from 'node:assert/strict'
import { after, before, describe, test } from 'node:test'

import { OPTION_DEFAULTS } from '../../src/common/optionDefaults.ts'
import { addMark, createDefaultMarks, packIds, unpackIds } from '../../src/common/workMarks.ts'
import { ensureBuilt, findChrome, storedList, storedListIds, storedLists, until } from './helpers.mjs'
import { ARCHIVE, launch, linkWrites, openMenu, openTab, pickRow, relayWrites, rerun, settled, stored, viewDrawn, visit } from './trackedPages.mjs'

const chromePath = findChrome()
const skip = chromePath ? false : 'Chrome not found (set CHROME_PATH to a Chrome/Chromium binary)'

const TO_READ = `${ARCHIVE}/users/me/readings?show=to-read`
const KEY = 'marked-for-later:me'
const VIEW = '.AO3E--search-view'
const RESULTS = '.AO3E--search-view--results > li.blurb:not(.AO3E--search-view--hidden)'
const STATUS_ROWS = '.AO3E--search-view--group[data-ao3e-facet="status"] .AO3E--search-view--row'
/** Three pages of the view's default fifty. */
const LISTED = 120

function blurb(id) {
  return `<li class="reading work blurb group" id="work_${id}" role="article">
    <div class="header module">
      <h4 class="heading"><a href="/works/${id}">Work ${id}</a> by <a rel="author" href="/users/someone/pseuds/someone">someone</a></h4>
      <h5 class="fandoms heading"><span class="landmark">Fandoms:</span> <a class="tag" href="/tags/Some%20Fandom/works">Some Fandom</a></h5>
      <p class="datetime">19 Jun 2012</p>
    </div>
    <ul class="tags commas"><li class="freeforms"><a class="tag" href="/tags/Tag%20${id % 3}/works">Tag ${id % 3}</a></li></ul>
    <dl class="stats"><dt class="words">Words:</dt><dd class="words">${id * 100}</dd>
      <dt class="kudos">Kudos:</dt><dd class="kudos">${id}</dd></dl>
  </li>`
}

const PAGE = `<!doctype html><html><head><meta charset="utf-8"><title>Marked for Later</title></head>
<body class="logged-in">
  <div id="header"><a href="/users/me/preferences">Preferences</a></div>
  <div id="main" class="readings-index dashboard region">
    <h2 class="heading">Marked for Later</h2>
    <ul class="navigation actions" role="navigation">
      <li><a href="/users/me/readings">History</a></li>
      <li><span class="current">Marked for Later</span></li>
    </ul>
    <ol class="reading work index group">${Array.from({ length: 20 }, (_, i) => blurb(i + 1)).join('')}</ol>
  </div>
</body></html>`

/** The default marks, and one of the reader's own that says nothing about whether a work is read. */
function markTable() {
  const marks = addMark(createDefaultMarks(), 'Pick')
  delete marks.pick.triggerAlias
  marks.pick.hideSearchResult = false
  return { ...OPTION_DEFAULTS.workMarks, enabled: true, marks }
}

const SEED = {
  'option.searchMarkedForLater': true,
  'option.workMarks': markTable(),
  ...storedLists({
    [KEY]: {
      scrapedAt: Date.now(),
      blurbsHtml: Array.from({ length: LISTED }, (_, i) => blurb(i + 1)),
      descriptor: { sourceId: 'marked-for-later', label: 'Marked for Later — me', listUrl: TO_READ },
    },
  }),
}

function route(url) {
  return url.pathname === '/users/me/readings' ? PAGE : null
}

/** Mark the view's own node, to tell later whether it is still the same one. */
function tagView(tab) {
  return tab.$eval(VIEW, (el) => {
    el.__ao3eSame = true
  })
}

function sameView(tab) {
  return tab.evaluate(sel => document.querySelector(sel)?.__ao3eSame === true, VIEW)
}

function currentPage(tab) {
  return tab.$eval('.AO3E--search-view--pager [aria-current="page"]', el => el.textContent.trim())
}

function sortedBy(tab) {
  return tab.$eval('.AO3E--search-view--sort-row select', el => el.value)
}

const shownIds = tab => tab.$$eval(RESULTS, els => els.map(li => li.id.replace('work_', '')))

/** The Status facet's count for `value`, or null when it has no row. */
function statusCount(tab, value) {
  return tab.$$eval(STATUS_ROWS, (rows, name) => {
    const row = rows.find(el => el.querySelector('.AO3E--search-view--row-name').textContent === name)
    return row ? Number(row.querySelector('.AO3E--search-view--row-count').textContent.replace(/\D/g, '')) : null
  }, value)
}

/** Open page `n` of the view, and the kudos sort, as a reader settling into the list would. */
async function settleIn(tab, n) {
  await tab.select('.AO3E--search-view--sort-row select', 'kudos')
  await tab.evaluate((label) => {
    const button = [...document.querySelectorAll('.AO3E--search-view--pager button')].find(b => b.textContent.trim() === label)
    button.click()
  }, String(n))
  await tab.waitForFunction(label => document.querySelector('.AO3E--search-view--pager [aria-current="page"]')?.textContent.trim() === label, {}, String(n))
}

/** Open work `id`'s menu from its clock and pick the row that marks it `markId`, waiting out the run the write asks for. */
async function markFromView(tab, id, markId) {
  await openMenu(tab, () => tab.$eval(`#work_${id} h4.heading .AO3E--indicator--mark-saved`, el => el.click()))
  await rerun(tab, async () => assert.equal(await pickRow(tab, 'mark', markId), true, `the menu offers ${markId}`))
}

async function carrying(tab, markId) {
  const table = await stored(tab, 'option.workMarks')
  return [...unpackIds(table.marks[markId].items ?? '')].sort()
}

/**
 * A mark set or cleared on a work in a search view is shown in that view where
 * it is: the work is drawn again with what it now carries, or leaves when the
 * list no longer has it, and the facets are counted again. The view itself,
 * its page, its sort and the scroll stay; so it is in another tab showing the
 * same list.
 */
describe('a mark in a search view is shown in place', { skip }, () => {
  let browser

  before(async () => {
    ensureBuilt()
    browser = await launch(chromePath)
  }, { timeout: 180000 })

  after(async () => {
    await browser?.close()
  })

  async function open() {
    const tab = await openTab(browser, { seed: SEED, route })
    await tab.evaluateOnNewDocument(relayWrites)
    await visit(tab, TO_READ)
    await settled(tab)
    await viewDrawn(tab)
    return tab
  }

  test('a work marked read leaves the list, and the view stays where it was', { timeout: 60000 }, async () => {
    const tab = await open()
    try {
      await settleIn(tab, 2)
      await tab.evaluate(() => window.scrollTo(0, 600))
      const scrolled = await tab.evaluate(() => window.scrollY)
      const unread = await statusCount(tab, 'Unread')
      const [taken] = await shownIds(tab)
      await tagView(tab)

      await markFromView(tab, taken, 'read')

      assert.deepEqual(await carrying(tab, 'read'), [taken])
      assert.equal((await shownIds(tab)).includes(taken), false, 'the work leaves the view')
      assert.equal(await statusCount(tab, 'Unread'), unread - 1)
      assert.equal(await sameView(tab), true, 'the view is the same one')
      assert.equal(await currentPage(tab), '2')
      assert.equal(await sortedBy(tab), 'kudos')
      assert.equal(await tab.evaluate(() => window.scrollY), scrolled)
      await until('the work to come off the stored copy', async () => !storedListIds(await storedList(tab, KEY)).includes(taken))
    }
    finally {
      await tab.close()
    }
  })

  test('a mark that keeps the work on the list draws it again and counts it', { timeout: 60000 }, async () => {
    const tab = await open()
    try {
      await settleIn(tab, 2)
      const [picked] = await shownIds(tab)
      await tagView(tab)
      assert.equal(await statusCount(tab, 'Pick'), null)

      await markFromView(tab, picked, 'pick')

      assert.deepEqual(await carrying(tab, 'pick'), [picked])
      assert.equal((await shownIds(tab)).includes(picked), true, 'the work stays')
      assert.equal(await tab.$(`#work_${picked} h4.heading .AO3E--indicator--mark-pick`) !== null, true, 'its title shows the mark')
      assert.equal(await statusCount(tab, 'Pick'), 1)
      assert.equal(await sameView(tab), true, 'the view is the same one')
      assert.equal(await currentPage(tab), '2')
      assert.ok(storedListIds(await storedList(tab, KEY)).includes(picked), 'it stays on the stored copy')
    }
    finally {
      await tab.close()
    }
  })

  test('another tab showing the list follows a mark made in the first', { timeout: 60000 }, async () => {
    const marking = await open()
    const other = await open()
    try {
      await linkWrites([marking, other])
      await other.bringToFront()
      await settleIn(other, 2)
      const [taken] = await shownIds(other)
      await tagView(other)
      await marking.bringToFront()

      const otherRuns = await other.evaluate(() => Number(document.documentElement.dataset.ao3eRuns ?? 0))
      const table = markTable()
      table.marks.read.items = packIds([taken])
      await rerun(marking, () => marking.evaluate(v => window.browser.storage.local.set({ 'option.workMarks': v }), table))
      await settled(other, otherRuns)

      await other.bringToFront()
      assert.equal((await shownIds(other)).includes(taken), false, 'the work leaves the other tab’s view')
      assert.equal(await sameView(other), true, 'the other tab’s view is the same one')
      assert.equal(await currentPage(other), '2')
    }
    finally {
      await marking.close()
      await other.close()
    }
  })
})
