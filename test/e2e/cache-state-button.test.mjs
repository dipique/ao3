import assert from 'node:assert/strict'
import { after, before, describe, test } from 'node:test'

import { ensureBuilt, findChrome, until } from './helpers.mjs'
import { ARCHIVE, launch, openTab, viewDrawn, visit } from './trackedPages.mjs'

const chromePath = findChrome()
const skip = chromePath ? false : 'Chrome not found (set CHROME_PATH to a Chrome/Chromium binary)'

const WORK_ID = '4815162'
const SID = Number(WORK_ID).toString(36)
const SEARCH_URL = `${ARCHIVE}/works/search?work_search%5Bquery%5D=bees`
const WORK_URL = `${ARCHIVE}/works/${WORK_ID}`

/** Search results holding the one work. */
const SEARCH_PAGE = `<!doctype html>
<html><head><meta charset="utf-8"><title>Search Works</title></head><body>
  <div id="main" class="works-search region">
    <h3 class="heading">1 Found</h3>
    <ol class="work index group">
      <li id="work_${WORK_ID}" class="work blurb group" role="article">
        <div class="header module"><!-- updated_at=1770858000 --><h4 class="heading"><a href="/works/${WORK_ID}">A listed work</a>
          by <a rel="author" href="/users/writer/pseuds/writer">writer</a></h4>
          <p class="datetime">12 Feb 2026</p></div>
        <blockquote class="userstuff summary"><p>Buzzing.</p></blockquote>
        <dl class="stats"><dt class="words">Words:</dt><dd class="words">4,200</dd>
          <dt class="chapters">Chapters:</dt><dd class="chapters">1/1</dd></dl>
      </li>
    </ol>
  </div>
</body></html>`

/** The work's own page, as AO3 serves it whole. */
const WORK_PAGE = `<!doctype html>
<html><head><meta charset="utf-8"><title>A work</title></head><body>
  <div id="main" class="works-show">
    <div class="wrapper">
      <dl class="work meta group">
        <dt class="fandom tags">Fandom:</dt>
        <dd class="fandom tags"><ul class="commas"><li><a class="tag" href="/tags/Bees/works">Bees</a></li></ul></dd>
        <dt class="language">Language:</dt><dd class="language">English</dd>
        <dt class="stats">Stats:</dt>
        <dd class="stats"><dl class="stats">
          <dt class="published">Published:</dt><dd class="published">2026-02-12</dd>
          <dt class="words">Words:</dt><dd class="words">4,200</dd>
          <dt class="chapters">Chapters:</dt><dd class="chapters">1/1</dd>
        </dl></dd>
      </dl>
    </div>
    <div id="workskin">
      <div class="preface group">
        <h2 class="title heading">The visited work</h2>
        <h3 class="byline heading"><a rel="author" href="/users/writer/pseuds/writer">writer</a></h3>
        <div class="summary module"><h3 class="heading">Summary:</h3><blockquote class="userstuff"><p>Buzzing.</p></blockquote></div>
      </div>
      <div id="chapters" role="article"><div class="userstuff"><p>The only chapter buzzes.</p></div></div>
    </div>
  </div>
</body></html>`

const READINGS_URL = `${ARCHIVE}/users/me/readings?show=to-read`
const READ_LATER_A = '1010101'
const READ_LATER_B = '2020202'

function readingBlurb(id, title) {
  return `<li class="reading work blurb group" id="work_${id}">
    <div class="header module"><h4 class="heading"><a href="/works/${id}">${title}</a>
      by <a rel="author" href="/users/writer/pseuds/writer">writer</a></h4></div>
    <dl class="stats"><dt class="words">Words:</dt><dd class="words">1,000</dd>
      <dt class="chapters">Chapters:</dt><dd class="chapters">1/1</dd></dl>
  </li>`
}

/** The reader's Marked for Later list, which opens as a search view. */
const READINGS_PAGE = `<!doctype html>
<html><head><meta charset="utf-8"><meta name="csrf-token" content="token"><title>Marked for Later</title></head>
<body class="logged-in">
  <div id="header"><a href="/users/me/preferences">Preferences</a></div>
  <div id="main">
    <ul class="navigation actions"><li><span class="current">Marked for Later</span></li></ul>
    <ol class="reading work index group">
      ${readingBlurb(READ_LATER_A, 'Saved first')}
      ${readingBlurb(READ_LATER_B, 'Saved second')}
    </ol>
  </div>
</body></html>`

const BUTTON = '[data-ao3e-action="cache-state"]'
const LISTED = `#work_${WORK_ID} h4.heading ${BUTTON}`
const TITLED = `#workskin h2.title ${BUTTON}`

/** The work page's summary rewritten on screen, which a stored blurb must not take up. */
const REPLACE_BUZZING = { enabled: true, rules: [{ find: 'Buzzing', replace: 'Humming', caseSensitive: false, matchCasing: false, wholeWord: false }] }

/**
 * With the button on, each work's title carries a download icon showing how
 * much of it is cached; each press caches the blurb, then the text, then
 * forgets both.
 */
describe('cache state button beside a work\'s title', { skip }, () => {
  let browser

  before(async () => {
    ensureBuilt()
    browser = await launch(chromePath)
  }, { timeout: 180000 })

  after(async () => {
    await browser?.close()
  })

  const open = async (url, seed = {}) => {
    const requests = []
    const tab = await openTab(browser, {
      seed: { 'option.cacheStateButton': true, ...seed },
      route: u => u.pathname === `/works/${WORK_ID}` ? WORK_PAGE : u.pathname.endsWith('/readings') ? READINGS_PAGE : SEARCH_PAGE,
      requests,
    })
    await visit(tab, url)
    return { tab, requests }
  }

  const read = (tab, key) => tab.evaluate(async k => (await browser.storage.local.get(k))[k] ?? null, key)
  const state = (tab, selector) => tab.evaluate(s => document.querySelector(s)?.dataset.ao3eState ?? null, selector)
  const press = (tab, selector) => tab.evaluate(s => document.querySelector(s).click(), selector)

  test('a listed work goes from uncached to its blurb, to its text, and back to uncached', async () => {
    const { tab, requests } = await open(SEARCH_URL)
    try {
      await until('the button shows the work uncached', async () => await state(tab, LISTED) === 'none')

      await press(tab, LISTED)
      await until('the blurb is stored', async () => !!await read(tab, `blurb.${SID}`))
      assert.match((await read(tab, `blurb.${SID}`)).html, /A listed work[\s\S]*Buzzing/)
      assert.doesNotMatch((await read(tab, `blurb.${SID}`)).html, /AO3E/)
      assert.equal((await read(tab, `blurbData.${SID}`)).src, 'listing')
      await until('the button shows the blurb cached', async () => await state(tab, LISTED) === 'blurb')
      assert.equal(requests.filter(url => url.includes(`/works/${WORK_ID}`)).length, 0, 'the blurb is the page\'s own')

      await press(tab, LISTED)
      await until('the text is stored', async () => !!await read(tab, `workText.${WORK_ID}`))
      assert.match((await read(tab, `workText.${WORK_ID}`)).html, /The only chapter buzzes/)
      assert.equal((await read(tab, 'workTextIndex'))[WORK_ID].words, 4200)
      await until('the button shows the text cached', async () => await state(tab, LISTED) === 'text')

      await press(tab, LISTED)
      await until('the text is forgotten', async () => await read(tab, `workText.${WORK_ID}`) === null)
      assert.equal(await read(tab, `blurb.${SID}`), null)
      assert.equal(await read(tab, `blurbData.${SID}`), null)
      assert.equal((await read(tab, 'workTextIndex'))?.[WORK_ID], undefined)
      await until('the button shows the work uncached', async () => await state(tab, LISTED) === 'none')
    }
    finally {
      await tab.close()
    }
  })

  test('the work page\'s title carries the button, and caches the blurb from the page as the author wrote it', async () => {
    const { tab } = await open(WORK_URL, { 'option.textReplacements': REPLACE_BUZZING })
    try {
      await until('the button shows the work uncached', async () => await state(tab, TITLED) === 'none')
      assert.match(await tab.$eval('#workskin .summary blockquote', el => el.textContent), /Humming/)
      await press(tab, TITLED)
      await until('the blurb is stored', async () => !!await read(tab, `blurb.${SID}`))
      assert.match((await read(tab, `blurb.${SID}`)).html, /The visited work[\s\S]*Buzzing/)
      assert.doesNotMatch((await read(tab, `blurb.${SID}`)).html, /Humming|AO3E/)
      assert.equal((await read(tab, `blurbData.${SID}`)).src, 'workPage')
      await until('the button shows the blurb cached', async () => await state(tab, TITLED) === 'blurb')
    }
    finally {
      await tab.close()
    }
  })

  test('a work whose text another page cached shows it', async () => {
    const { tab } = await open(SEARCH_URL)
    try {
      await until('the button shows the work uncached', async () => await state(tab, LISTED) === 'none')
      await tab.evaluate(async (id) => {
        await browser.storage.local.set({
          [`workText.${id}`]: { html: '<div>Kept elsewhere.</div>' },
          workTextIndex: { [id]: { size: 26, updatedAt: 0, chapters: 1, words: 4200, fetchedAt: Date.now(), attemptedAt: Date.now(), v: 1 } },
        })
      }, WORK_ID)
      await until('the button shows the text cached', async () => await state(tab, LISTED) === 'text')
    }
    finally {
      await tab.close()
    }
  })

  test('a search view\'s works carry one button each, showing the blurbs the view stored', async () => {
    const { tab } = await open(READINGS_URL, { 'option.searchMarkedForLater': true })
    try {
      await viewDrawn(tab)
      const views = () => tab.evaluate(b => [...document.querySelectorAll('.AO3E--search-view--results > li.blurb')]
        .map(li => [...li.querySelectorAll(`h4.heading ${b}`)].map(el => el.dataset.ao3eState)), BUTTON)
      await until('both works show their blurb cached', async () => JSON.stringify(await views()) === JSON.stringify([['blurb'], ['blurb']]))
      for (const id of [READ_LATER_A, READ_LATER_B])
        assert.doesNotMatch((await read(tab, `blurb.${Number(id).toString(36)}`)).html, /AO3E/)
    }
    finally {
      await tab.close()
    }
  })

  test('nothing is drawn with the button off', async () => {
    const { tab } = await open(SEARCH_URL, { 'option.cacheStateButton': false })
    try {
      // The run has settled: every unit it ran is ready.
      assert.equal(await tab.$(LISTED), null)
    }
    finally {
      await tab.close()
    }
  })
})
