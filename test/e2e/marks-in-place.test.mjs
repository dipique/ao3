import assert from 'node:assert/strict'
import { after, before, describe, test } from 'node:test'

import { REOPEN_GUARD_MS } from '../../src/common/constants.ts'
import { OPTION_DEFAULTS } from '../../src/common/optionDefaults.ts'
import { createDefaultMarks, packIds, unpackIds } from '../../src/common/workMarks.ts'
import { ensureBuilt, findChrome } from './helpers.mjs'
import { COLLAPSED, drawn, drawnFresh, loadPage, stillTagged, tag, tickClock, TOOLBAR, TOOLS, writeOption } from './rerunPages.mjs'
import { launch, openMenu, pickRow, rerun, stored } from './trackedPages.mjs'

const chromePath = findChrome()
const skip = chromePath ? false : 'Chrome not found (set CHROME_PATH to a Chrome/Chromium binary)'

/** A read work collapses in a listing, so a mark changes how a work is drawn as well as its indicator. */
function markTable() {
  const marks = createDefaultMarks()
  marks.read.hideSearchResult = true
  return { ...OPTION_DEFAULTS.workMarks, enabled: true, marks, hideMode: 'collapse' }
}

const SEED = {
  'option.rules': {
    enabled: true,
    colors: {},
    filters: [{ target: 'F', value: 'Angst', matcher: 'exact', behavior: 'collapse' }],
  },
  'option.markForLaterToolbar': true,
  'option.workMarks': markTable(),
}

/** The works carrying `markId`, by the stored table. */
async function carrying(tab, markId) {
  const table = await stored(tab, 'option.workMarks')
  return [...unpackIds(table.marks[markId].items ?? '')].sort()
}

/** Open the work menu on `selector` and pick its row that does `action` to `markId`, waiting out the run the write asks for. */
async function pickMark(tab, selector, action, markId) {
  // The page's clock is stopped, and a menu opens only once the last one is far enough behind it.
  await tickClock(tab, REOPEN_GUARD_MS)
  await openMenu(tab, () => tab.$eval(selector, el => el.dispatchEvent(
    new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 40, clientY: 40 }),
  )))
  await rerun(tab, async () => assert.equal(await pickRow(tab, action, markId), true, `the menu offers to ${action} ${markId}`))
}

/**
 * A mark set or cleared on a work is shown where the page already is: the
 * work's indicator and whether it is hidden change, and nothing else is drawn
 * again. Whatever the page shows then is what a page loaded with the stored
 * table shows.
 */
describe('a mark is shown in place', { skip }, () => {
  let browser
  const tabs = {}

  before(async () => {
    ensureBuilt()
    browser = await launch(chromePath)
    tabs.listing = await loadPage(browser, 'listing', SEED)
    tabs.work = await loadPage(browser, 'work', SEED)
  }, { timeout: 180000 })

  after(async () => {
    await browser?.close()
  })

  test('picked from a listing’s work menu, and taken off again', async () => {
    const tab = tabs.listing
    await tab.bringToFront()
    const before = await drawn(tab)
    for (const node of [COLLAPSED, TOOLBAR])
      await tag(tab, node)

    await pickMark(tab, '#work_1 h4.heading a', 'mark', 'read')
    assert.deepEqual(await carrying(tab, 'read'), ['1'])
    assert.equal(await tab.$('#work_1 .AO3E--hide-works--msg') !== null, true, 'the read work collapses')
    assert.equal(await drawn(tab), await drawnFresh(browser, tab, 'listing'))
    for (const node of [COLLAPSED, TOOLBAR])
      assert.equal(await stillTagged(tab, node), true, `${node} was drawn again`)

    // Collapsed, its title is out of reach until the reader shows it.
    await tab.click('#work_1 .AO3E--hide-works--msg .actions button')
    await pickMark(tab, '#work_1 h4.heading a', 'unmark', 'read')
    assert.deepEqual(await carrying(tab, 'read'), [])
    assert.equal(await drawn(tab), before)
    for (const node of [COLLAPSED, TOOLBAR])
      assert.equal(await stillTagged(tab, node), true, `${node} was drawn again`)
  })

  test('written by another tab, on a work the listing holds', async () => {
    const tab = tabs.listing
    await tab.bringToFront()
    const before = await drawn(tab)
    for (const node of [COLLAPSED, TOOLBAR])
      await tag(tab, node)
    const table = markTable()
    table.marks.good.items = packIds(['3'])
    await rerun(tab, () => writeOption(tab, 'workMarks', table))
    assert.equal(await drawn(tab), await drawnFresh(browser, tab, 'listing'))
    for (const node of [COLLAPSED, TOOLBAR])
      assert.equal(await stillTagged(tab, node), true, `${node} was drawn again`)

    await rerun(tab, () => writeOption(tab, 'workMarks', markTable()))
    assert.equal(await drawn(tab), before)
  })

  test('picked on the work’s own page', async () => {
    const tab = tabs.work
    await tab.bringToFront()
    const before = await drawn(tab)
    for (const node of [TOOLS, TOOLBAR])
      await tag(tab, node)

    await pickMark(tab, '#workskin > .preface.group > h2.title.heading', 'mark', 'good')
    assert.deepEqual(await carrying(tab, 'good'), ['1'])
    assert.equal(await drawn(tab), await drawnFresh(browser, tab, 'work'))
    for (const node of [TOOLS, TOOLBAR])
      assert.equal(await stillTagged(tab, node), true, `${node} was drawn again`)

    await pickMark(tab, '#workskin > .preface.group > h2.title.heading', 'unmark', 'good')
    assert.deepEqual(await carrying(tab, 'good'), [])
    assert.equal(await drawn(tab), before)
  })
})
