import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { after, before, beforeEach, describe, test } from 'node:test'

import { DIST, ensureBuilt, findChrome, installMock, launch } from './helpers.mjs'
import { menuClosed, menuRows, openMenu, pickRow, settled } from './trackedPages.mjs'

const chromePath = findChrome()
const skip = chromePath ? false : 'Chrome not found (set CHROME_PATH to a Chrome/Chromium binary)'

const SEED = {
  'option.tagToolbar': true,
  'option.fandomToolbar': true,
  'option.rules': {
    enabled: true,
    colors: {},
    filters: [{ target: 'F', value: 'Waff', matcher: 'exact', behavior: 'highlight' }],
  },
}

/** One `dd` of a work page's tag box, in AO3's own shape. */
function tagRow(kind, label, tags) {
  return `
    <dt class="${kind} tags">${label}:</dt>
    <dd class="${kind} tags">
      <ul class="commas">
        ${tags.map(t => `<li><a class="tag" href="/tags/${encodeURIComponent(t)}/works">${t}</a></li>`).join('')}
      </ul>
    </dd>`
}

/** A work page's header: the tag box above the work, its title and byline. */
const PAGE = `
<div id="main" class="works-show">
  <div class="wrapper">
    <dl class="work meta group">
      ${tagRow('rating', 'Rating', ['General Audiences'])}
      ${tagRow('warning', 'Archive Warning', ['No Archive Warnings Apply'])}
      ${tagRow('fandom', 'Fandom', ['Some Fandom'])}
      ${tagRow('relationship', 'Relationship', ['A/B'])}
      ${tagRow('character', 'Characters', ['A', 'B'])}
      ${tagRow('freeform', 'Additional Tags', ['Fluff', 'Waff'])}
      <dt class="language">Language:</dt>
      <dd class="language" lang="en">English</dd>
    </dl>
  </div>
  <div id="workskin">
    <div class="preface group">
      <h2 class="title heading">A work</h2>
      <h3 class="byline heading">Anonymous</h3>
    </div>
  </div>
</div>
`

/**
 * The tag box at the top of a work page offers the same rule rows as the tags
 * in a listing's blurbs, and none of the rows that drive a search filter: the
 * page has no search to filter.
 */
describe('rule menus on a work page\'s tags', { skip }, () => {
  let browser
  let page
  let js

  before(async () => {
    ensureBuilt()
    js = await readFile(join(DIST, 'content_script', 'content_script.js'), 'utf8')
    browser = await launch(chromePath)
  }, { timeout: 180000 })

  after(async () => {
    await page?.close()
    await browser?.close()
  })

  beforeEach(async () => {
    await page?.close()
    page = await browser.newPage()
    await page.goto('about:blank')
    await page.evaluate(installMock, SEED)
    await page.evaluate((html) => {
      document.body.innerHTML = html
    }, PAGE)
    await page.addScriptTag({ content: js })
    await settled(page)
  })

  /** Right-click the tag in the `kind` row of the tag box reading `text`; returns the menu's own rows. */
  const openMenuOn = async (kind, text) => {
    await openMenu(page, () => page.evaluate((k, want) => {
      const link = [...document.querySelectorAll(`dl.work.meta dd.${k} a.tag`)]
        .find(a => a.textContent.trim() === want)
      link.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 40, clientY: 40 }))
    }, kind, text))
    return (await menuRows(page)).filter(row => !row.submenu)
  }

  const storedRule = value => page.evaluate(async (want) => {
    const { 'option.rules': rules } = await window.browser.storage.local.get('option.rules')
    return rules.filters.find(r => r.value === want)
  }, value)

  test('every tag in the box opens a menu', async () => {
    const missing = await page.evaluate(() => [...document.querySelectorAll('dl.work.meta a.tag')]
      .filter(a => !a.classList.contains('AO3E--menu-trigger'))
      .map(a => a.textContent.trim()))
    assert.deepEqual(missing, [])
  })

  test('a tag\'s menu offers the rule rows and no search-filter rows', async () => {
    const rows = await openMenuOn('freeform', 'Fluff')
    const actions = rows.map(row => row.action)
    for (const action of ['hide', 'collapse', 'always-show', 'highlight', 'hide-tag'])
      assert.ok(actions.includes(action), `offers ${action}`)
    assert.deepEqual(rows.filter(row => row.scope === 'search'), [])
  })

  test('picking a row writes the tag\'s rule', async () => {
    await openMenuOn('freeform', 'Fluff')
    assert.ok(await pickRow(page, 'highlight'))
    await menuClosed(page)
    assert.deepEqual(await storedRule('Fluff'), { target: 'F', value: 'Fluff', matcher: 'exact', behavior: 'highlight' })
  })

  test('a tag a rule already highlights shows it in the menu, and choosing it again clears the rule', async () => {
    const rows = await openMenuOn('freeform', 'Waff')
    assert.equal(rows.find(row => row.action === 'highlight').active, true)
    assert.ok(await pickRow(page, 'highlight'))
    await menuClosed(page)
    assert.equal(await storedRule('Waff'), undefined)
  })

  test('a fandom\'s menu writes a fandom rule, with no search-filter rows', async () => {
    const rows = await openMenuOn('fandom', 'Some Fandom')
    assert.deepEqual(rows.filter(row => row.scope === 'search'), [])
    assert.ok(await pickRow(page, 'hide'))
    assert.ok(await pickRow(page, 'set-priority', '3'))
    await menuClosed(page)
    assert.deepEqual(await storedRule('Some Fandom'), { target: 'f', value: 'Some Fandom', matcher: 'exact', behavior: 'hide', priority: 3 })
  })
})
