import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { after, before, describe, test } from 'node:test'

import { DIST, ensureBuilt, findChrome, installMock, launch } from './helpers.mjs'
import { openToolbar, rerun, settled } from './trackedPages.mjs'

const chromePath = findChrome()
const skip = chromePath ? false : 'Chrome not found (set CHROME_PATH to a Chrome/Chromium binary)'

/**
 * "Blood" stands for "Gore", and "Fluff" for "Fluffy". A hide rule on the prime
 * "Blood" hides the work carrying "Gore"; a Hide Tag rule takes "Story" out of
 * every tag list and the sidebar.
 */
const SEED = {
  'option.tagSets': {
    enabled: true,
    sets: [
      { action: 'consolidate', inputs: ['Gore'], outputs: [{ name: 'Blood' }] },
      { action: 'consolidate', inputs: ['Fluffy'], outputs: [{ name: 'Fluff' }] },
    ],
  },
  'option.rules': {
    enabled: true,
    colors: {},
    filters: [
      { target: 'F', value: 'Blood', matcher: 'exact', behavior: 'hide' },
      { target: 'F', value: 'Story', matcher: 'exact', behavior: 'hideFilter' },
    ],
  },
}

const tagLink = t => `<a class="tag" href="https://archiveofourown.org/tags/${encodeURIComponent(t)}/works">${t}</a>`

function blurb(id, title, tags) {
  return `
    <li class="work blurb group" id="work_${id}">
      <div class="header module">
        <h4 class="heading">
          <a href="https://archiveofourown.org/works/${id}">${title}</a> by
          <a rel="author" href="https://archiveofourown.org/users/s/pseuds/s">s</a>
        </h4>
        <h5 class="fandoms heading"><span class="landmark">Fandoms:</span> ${tagLink('A Fandom')}</h5>
      </div>
      <ul class="tags commas">${tags.map(t => `<li class="freeforms">${tagLink(t)}</li>`).join('')}</ul>
    </li>`
}

const PAGE = `
<div id="main">
  <ol class="work index group">
    ${blurb(1, 'Hidden by the prime', ['Gore', 'Story'])}
    ${blurb(2, 'Shown', ['Fluffy', 'Story', 'Angst'])}
  </ol>
  <form id="work-filters" action="/tags/x/works">
    <dd><ul>
      <li id="row-story"><label for="ex_f_1"><input type="checkbox" name="exclude_work_search[freeform_ids][]" id="ex_f_1" value="1"><span class="indicator"></span><span>Story (12)</span></label></li>
      <li id="row-angst"><label for="ex_f_2"><input type="checkbox" name="exclude_work_search[freeform_ids][]" id="ex_f_2" value="2"><span class="indicator"></span><span>Angst (9)</span></label></li>
    </ul></dd>
  </form>
</div>
`

const PILL = '[data-ao3e-action="original-tags"]'

describe('the Show original tags pill', { skip }, () => {
  let browser
  let page

  before(async () => {
    ensureBuilt()
    const css = await readFile(join(DIST, 'content_script', 'content_script.css'), 'utf8')
    const js = await readFile(join(DIST, 'content_script', 'content_script.js'), 'utf8')
    browser = await launch(chromePath)
    page = await browser.newPage()
    await page.goto('about:blank')
    await page.evaluate(installMock, SEED)
    await page.evaluate((body) => {
      document.body.innerHTML = body
    }, PAGE)
    await page.addStyleTag({ content: css })
    await page.addScriptTag({ content: js })
    await settled(page)
  }, { timeout: 180000 })

  after(async () => {
    await browser?.close()
  })

  /** The tags the shown work's list shows, in order. */
  const shownTags = () => page.evaluate(() => [...document.querySelectorAll('#work_2 ul.tags a.tag')]
    .filter(a => a.checkVisibility())
    .map(a => a.textContent))
  const rowShows = id => page.evaluate(sel => document.getElementById(sel).checkVisibility(), id)
  const hiddenWorks = () => page.evaluate(() => [1, 2].filter(id => document.getElementById(`work_${id}`).hidden))
  const stored = () => page.evaluate(async () => (await window.browser.storage.local.get('option.showOriginalTags'))['option.showOriginalTags'])

  const press = async () => {
    await openToolbar(page)
    await rerun(page, () => page.click(PILL))
  }

  test('the changed tags show at first', async () => {
    assert.deepEqual(await shownTags(), ['Fluff', 'Angst'])
    assert.equal(await rowShows('row-story'), false)
    assert.deepEqual(await hiddenWorks(), [1])
  })

  test('pressed, it shows the tags AO3 sent and the sidebar rows Hide Tag rules took out, and the rules still read the changed tags', async () => {
    await press()
    assert.equal(await stored(), true)
    assert.equal(await page.$eval(PILL, el => el.getAttribute('aria-pressed')), 'true')
    assert.deepEqual(await shownTags(), ['Fluffy', 'Story', 'Angst'])
    assert.equal(await rowShows('row-story'), true)
    assert.equal(await rowShows('row-angst'), true)
    assert.deepEqual(await hiddenWorks(), [1], 'the rule on the prime still hides the work carrying its synonym')
  })

  test('pressed again, the changed tags are back', async () => {
    await press()
    assert.equal(await stored(), false)
    assert.equal(await page.$eval(PILL, el => el.getAttribute('aria-pressed')), 'false')
    assert.deepEqual(await shownTags(), ['Fluff', 'Angst'])
    assert.equal(await rowShows('row-story'), false)
  })
})
