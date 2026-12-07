import assert from 'node:assert/strict'
import { after, before, describe, test } from 'node:test'

import { ensureBuilt, findChrome, storedLists } from './helpers.mjs'
import { ARCHIVE, launch, openTab, rerun, settled, viewDrawn, visit } from './trackedPages.mjs'

const chromePath = findChrome()
const skip = chromePath ? false : 'Chrome not found (set CHROME_PATH to a Chrome/Chromium binary)'

const TO_READ = `${ARCHIVE}/users/me/readings?show=to-read`
const HOST = '.AO3E--search-host'
const VIEW = '.AO3E--search-view'
const RESULTS = '.AO3E--search-view--results > li.blurb:not(.AO3E--search-view--hidden)'
const NATIVE = '#main ol.reading.work.index.group:not(.AO3E--search-view--results)'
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

const SEED = {
  'option.searchMarkedForLater': true,
  ...storedLists({
    'marked-for-later:me': {
      scrapedAt: Date.now(),
      blurbsHtml: Array.from({ length: LISTED }, (_, i) => blurb(i + 1)),
      descriptor: { sourceId: 'marked-for-later', label: 'Marked for Later — me', listUrl: TO_READ },
    },
  }),
}

function route(url) {
  return url.pathname === '/users/me/readings' ? PAGE : null
}

function writeOption(tab, key, value) {
  return tab.evaluate((k, v) => window.browser.storage.local.set({ [`option.${k}`]: v }), key, value)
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

/** Open page `n` of the view, and the kudos sort, as a reader settling into the list would. */
async function settleIn(tab, n) {
  await tab.select('.AO3E--search-view--sort-row select', 'kudos')
  await tab.evaluate((label) => {
    const button = [...document.querySelectorAll('.AO3E--search-view--pager button')].find(b => b.textContent.trim() === label)
    button.click()
  }, String(n))
  await tab.waitForFunction(label => document.querySelector('.AO3E--search-view--pager [aria-current="page"]')?.textContent.trim() === label, {}, String(n))
}

/**
 * An options change while a search view is on screen. The view stays: a change
 * it doesn't read leaves its very node, its page and the scroll where they
 * were; one it does read redraws it under the new options, with the reader's
 * filters, sort and page kept; and one that switches off the feature that
 * opened it puts the listing back.
 */
describe('a search view across an options change', { skip }, () => {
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
    await visit(tab, TO_READ)
    await settled(tab)
    await viewDrawn(tab)
    return tab
  }

  test('a change the view does not read leaves it as it was', { timeout: 60000 }, async () => {
    const tab = await open()
    try {
      await settleIn(tab, 2)
      await tab.evaluate(() => window.scrollTo(0, 600))
      const scrolled = await tab.evaluate(() => window.scrollY)
      await tagView(tab)

      await rerun(tab, () => writeOption(tab, 'styleWidth', 60))

      assert.equal(await sameView(tab), true, 'the view was drawn again')
      assert.equal(await currentPage(tab), '2')
      assert.equal(await sortedBy(tab), 'kudos')
      assert.equal(await tab.evaluate(() => window.scrollY), scrolled)
    }
    finally {
      await tab.close()
    }
  })

  test('a change the view reads redraws it, keeping the page and sort', { timeout: 60000 }, async () => {
    const tab = await open()
    try {
      await settleIn(tab, 2)
      await tagView(tab)

      await rerun(tab, () => writeOption(tab, 'rules', {
        enabled: true,
        colors: {},
        filters: [{ target: 'F', value: 'Tag 1', matcher: 'exact', behavior: 'highlight' }],
      }))
      await tab.waitForFunction(sel => document.querySelector(sel) && !document.querySelector(sel).__ao3eSame, {}, VIEW)
      await viewDrawn(tab)

      assert.equal(await currentPage(tab), '2')
      assert.equal(await sortedBy(tab), 'kudos')
      assert.ok(await tab.$(`${RESULTS} .AO3E--highlight-tag`), 'the new rule is drawn on the view')
    }
    finally {
      await tab.close()
    }
  })

  test('switching off the feature that opened the view puts the listing back', { timeout: 60000 }, async () => {
    const tab = await open()
    try {
      await rerun(tab, () => writeOption(tab, 'searchMarkedForLater', false))

      assert.equal(await tab.$(HOST), null)
      assert.equal(await tab.$eval(NATIVE, el => getComputedStyle(el).display !== 'none'), true)
    }
    finally {
      await tab.close()
    }
  })
})
