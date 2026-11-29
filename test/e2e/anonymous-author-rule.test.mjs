import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { after, before, describe, test } from 'node:test'

import { DIST, ensureBuilt, findChrome, installMock, launch } from './helpers.mjs'
import { settled } from './trackedPages.mjs'

const chromePath = findChrome()
const skip = chromePath ? false : 'Chrome not found (set CHROME_PATH to a Chrome/Chromium binary)'

/** An author rule for "Anonymous", spelt in a case AO3 never shows it in. */
const SEED = {
  'option.rules': {
    enabled: true,
    colors: {},
    filters: [
      { target: 'author', value: 'anonymous', matcher: 'exact', behavior: 'collapse' },
    ],
  },
}

/** A work posted anonymously, in AO3's markup: no author link, only the word. */
const ANONYMOUS_BLURB = `
  <li id="work_1" class="anonymous work blurb group work-1" role="article">
    <div class="anonymous header module">
      <h4 class="heading">
        <a href="https://archiveofourown.org/works/1">Not Hers</a>
        by
        <!-- do not cache -->
        Anonymous
        for <a href="https://archiveofourown.org/users/Giftee/gifts">Giftee</a>
      </h4>
      <h5 class="fandoms heading"><span class="landmark">Fandoms:</span> <a class="tag" href="https://archiveofourown.org/tags/A%20Fandom/works">A Fandom</a></h5>
    </div>
  </li>`

/** A work by a named author. */
const NAMED_BLURB = `
  <li id="work_2" class="work blurb group work-2 user-1" role="article">
    <div class="header module">
      <h4 class="heading">
        <a href="https://archiveofourown.org/works/2">Hers</a>
        by <a rel="author" href="https://archiveofourown.org/users/someone/pseuds/someone">someone</a>
      </h4>
      <h5 class="fandoms heading"><span class="landmark">Fandoms:</span> <a class="tag" href="https://archiveofourown.org/tags/A%20Fandom/works">A Fandom</a></h5>
    </div>
  </li>`

const PAGE = `<div id="main"><ol class="work index group">${ANONYMOUS_BLURB}${NAMED_BLURB}</ol></div>`

/** An author rule for "Anonymous" reaches the works AO3 shows with no author at all. */
describe('author rules on anonymous works', { skip }, () => {
  let browser
  let page

  before(async () => {
    ensureBuilt()
    // Injected as content rather than by URL: an about:blank document has an
    // opaque origin and can't load them cross-origin from a local server.
    const css = await readFile(join(DIST, 'content_script', 'content_script.css'), 'utf8')
    const js = await readFile(join(DIST, 'content_script', 'content_script.js'), 'utf8')
    browser = await launch(chromePath)
    page = await browser.newPage()
    await page.goto('about:blank')
    await page.evaluate(installMock, SEED)
    await page.evaluate((html) => {
      document.body.innerHTML = html
    }, PAGE)
    await page.addStyleTag({ content: css })
    await page.addScriptTag({ content: js })
    await settled(page)
  }, { timeout: 180000 })

  after(async () => {
    await browser?.close()
  })

  const hiddenBy = id => page.evaluate(sel => document.getElementById(sel)?.dataset.ao3eHiddenBy ?? null, id)
  const reason = id => page.evaluate(
    sel => document.getElementById(sel)?.querySelector('.AO3E--hide-works--reasons')?.textContent ?? null,
    id,
  )

  test('the anonymous work is collapsed by the rule, and says so', async () => {
    assert.equal(await hiddenBy('work_1'), 'authors')
    assert.match(await reason('work_1'), /Anonymous/)
  })

  test('a work with a named author is left alone', async () => {
    assert.equal(await hiddenBy('work_2'), null)
  })
})
