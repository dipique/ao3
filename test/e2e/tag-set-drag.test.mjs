import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { after, before, describe, test } from 'node:test'

import { DIST, ensureBuilt, findChrome, installMock, launch, until } from './helpers.mjs'
import { settled } from './trackedPages.mjs'

const chromePath = findChrome()
const skip = chromePath ? false : 'Chrome not found (set CHROME_PATH to a Chrome/Chromium binary)'

const ARCHIVE = 'https://archiveofourown.org'
const SETS = 'option.tagSets'
const RULES = 'option.rules'
/** The class on the tag a drag would drop on. */
const DROP_TARGET = 'AO3E--tag-drop-target'

const GORE_RULE = { target: 'F', value: 'Gore', matcher: 'exact', behavior: 'highlight' }

const link = name => `<a class="tag" href="${ARCHIVE}/tags/${encodeURIComponent(name)}/works">${name}</a>`

const PAGE = `
<div id="main">
  <ol class="work index group">
    <li class="blurb work" id="one">
      <h4 class="heading"><a href="${ARCHIVE}/works/1">A work</a></h4>
      <h5 class="fandoms heading"><span class="landmark">Fandoms:</span> ${link('Original Work')}</h5>
      <ul class="tags commas">
        <li class="freeforms">${link('Gore')}</li>
      </ul>
    </li>
    <li class="blurb work" id="two">
      <h4 class="heading"><a href="${ARCHIVE}/works/2">Another work</a></h4>
      <h5 class="fandoms heading"><span class="landmark">Fandoms:</span> ${link('Original Work')}</h5>
      <ul class="tags commas">
        <li class="freeforms">${link('Blood')}</li>
      </ul>
    </li>
  </ol>
</div>
`

/**
 * A tag of a work in a listing dragged onto another tag opens the tag set
 * editor on the page, holding a Consolidate set of the two. Which drops make
 * a set is `consolidateDraft`'s; this checks the drag reaches the editor, and
 * what saving it stores.
 */
describe('dragging a listing\'s tag onto another to consolidate them', { skip }, () => {
  let browser
  let css
  let js

  before(async () => {
    ensureBuilt()
    css = await readFile(join(DIST, 'content_script', 'content_script.css'), 'utf8')
    js = await readFile(join(DIST, 'content_script', 'content_script.js'), 'utf8')
    browser = await launch(chromePath)
  }, { timeout: 180000 })

  after(async () => {
    await browser?.close()
  })

  const open = async (tagSetsOn) => {
    const page = await browser.newPage()
    await page.setViewport({ width: 1000, height: 800 })
    await page.goto('about:blank')
    await page.evaluate(installMock, {
      [SETS]: { enabled: tagSetsOn, sets: [] },
      [RULES]: { enabled: true, colors: {}, filters: [GORE_RULE] },
    })
    await page.evaluate((html) => {
      document.body.innerHTML = html
    }, PAGE)
    await page.addStyleTag({ content: css })
    await page.addScriptTag({ content: js })
    await settled(page)
    return page
  }

  const read = (page, key) => page.evaluate(async k => (await browser.storage.local.get(k))[k] ?? null, key)

  const middle = async (page, selector) => {
    const box = await (await page.$(selector)).boundingBox()
    return { x: box.x + box.width / 2, y: box.y + box.height / 2 }
  }

  /**
   * Press the first tag link under `from` and let go over the first under
   * `onto`. The browser's drag trails the pointer, so the pointer is nudged
   * over the target first: until the target is marked as taking the drop when
   * `takesDrop`, else a few times.
   */
  const drag = async (page, from, onto, takesDrop) => {
    const target = `${onto} ul.tags a.tag`
    const start = await middle(page, `${from} ul.tags a.tag`)
    const end = await middle(page, target)
    await page.mouse.move(start.x, start.y)
    await page.mouse.down()
    await page.mouse.move(end.x, end.y, { steps: 10 })
    let nudges = 0
    const nudge = async () => {
      await page.mouse.move(end.x + (nudges++ % 2 ? 1 : -1), end.y)
      await page.evaluate(() => new Promise(requestAnimationFrame))
    }
    if (takesDrop) {
      await until('the target to be marked as taking the drop', async () => {
        await nudge()
        return page.$eval(target, (el, cls) => el.classList.contains(cls), DROP_TARGET)
      })
    }
    else {
      for (let i = 0; i < 3; i++)
        await nudge()
    }
    await page.mouse.up()
  }

  const press = (page, action) => page.$eval(`[role="dialog"] [data-ao3e-action="${action}"]`, el => el.click())

  test('the editor opens as a Consolidate set of the two, and saving it stores the set', async () => {
    const page = await open(true)
    try {
      await drag(page, '#one', '#two', true)
      const dialog = await page.waitForSelector('[role="dialog"]')
      assert.equal(await dialog.$eval('[data-ao3e-set-field="action"]', el => el.value), 'consolidate')
      assert.deepEqual(await dialog.$$eval('[data-ao3e-set-field="input"]', els => els.map(el => el.value)), ['Gore'])
      assert.deepEqual(await dialog.$$eval('[data-ao3e-set-field="output"]', els => els.map(el => el.value)), ['Blood'])

      // The rule on Gore would stop working, so the first Save asks about it; the second keeps the choice offered.
      await press(page, 'save')
      await dialog.waitForSelector('[data-ao3e-set-step="rules"]')
      await press(page, 'save')
      await until('the set to be stored', async () => (await read(page, SETS))?.sets?.length === 1)
      assert.deepEqual((await read(page, SETS)).sets, [{ action: 'consolidate', inputs: ['Gore'], outputs: [{ name: 'Blood' }] }])
      assert.deepEqual((await read(page, RULES)).filters, [{ ...GORE_RULE, value: 'Blood' }])
    }
    finally {
      await page.close()
    }
  })

  test('with tag sets off, the drop opens nothing', async () => {
    const page = await open(false)
    try {
      await drag(page, '#one', '#two', false)
      await page.evaluate(() => new Promise(requestAnimationFrame))
      assert.equal(await page.$('[role="dialog"]'), null)
    }
    finally {
      await page.close()
    }
  })
})
