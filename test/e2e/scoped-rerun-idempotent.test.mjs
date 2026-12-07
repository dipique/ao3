import assert from 'node:assert/strict'
import { after, before, describe, test } from 'node:test'

import { OPTION_DEFAULTS } from '../../src/common/optionDefaults.ts'
import { ensureBuilt, findChrome } from './helpers.mjs'
import { COLLAPSED, drawn, drawnFresh, loadPage, PAGES, stillTagged, tag, TOOLBAR, TOOLS, writeOption } from './rerunPages.mjs'
import { launch, rerun, stored } from './trackedPages.mjs'

const chromePath = findChrome()
const skip = chromePath ? false : 'Chrome not found (set CHROME_PATH to a Chrome/Chromium binary)'

/**
 * A change to one option re-runs only the units that read it. Each row of the
 * table names an option and a value to change it to. Written, the page must be
 * drawn as a page loaded with it would be; written back, exactly as it was; and
 * a node drawn by a unit the option doesn't reach must be the same node
 * throughout.
 *
 * `untouched` is a selector for such a node, on the page the row runs on. The
 * tools menu is drawn by a unit that reads no option, so no change draws it
 * again.
 */
const RULES = {
  enabled: true,
  colors: {},
  filters: [
    { target: 'F', value: 'Fluff', matcher: 'exact', behavior: 'highlight' },
    { target: 'F', value: 'Angst', matcher: 'exact', behavior: 'collapse' },
    { target: 'author', value: 'kept', matcher: 'exact', behavior: 'highlight' },
  ],
}

const SEED = {
  'option.rules': RULES,
  'option.tagToolbar': true,
  'option.fandomToolbar': true,
  'option.hideAuthorToolbar': true,
  'option.markForLaterToolbar': true,
  'option.completionToolbar': true,
  'option.cacheStateButton': true,
  'option.wordCountToolbar': { ...OPTION_DEFAULTS.wordCountToolbar, enabled: true },
}

const ROWS = [
  { key: 'styleWidthEnabled', value: false, untouched: TOOLS },
  { key: 'styleWidth', value: 60, untouched: TOOLS },
  { key: 'styleWidth', value: 60, page: 'work', untouched: TOOLS },
  { key: 'showStatsColumns', value: false, untouched: TOOLS },
  { key: 'forceAlignment', value: 'justify', page: 'work', untouched: TOOLS },
  { key: 'hideMutedAuthorNotices', value: true, page: 'work', untouched: TOOLS },
  { key: 'readerMode', value: true, page: 'work', untouched: TOOLS },
  { key: 'collapsibleDashboard', value: true, untouched: TOOLS },
  { key: 'compressSearchUrls', value: true, untouched: TOOLS },
  { key: 'searchLanguage', value: { enabled: true, language: { value: 'en', label: 'English' } }, untouched: TOOLS },
  { key: 'searchWordCount', value: { enabled: true, from: 1000, to: null }, untouched: TOOLS },
  { key: 'searchCompletion', value: { enabled: true, completion: 'incomplete' }, untouched: TOOLS },
  { key: 'searchCrossovers', value: { enabled: true, crossovers: 'only' }, untouched: TOOLS },
  { key: 'wordsPerMinute', value: 100, untouched: COLLAPSED },
  { key: 'showKudosHitsRatio', value: false, untouched: COLLAPSED },
  { key: 'wordsPerMinute', value: 100, page: 'work', untouched: TOOLS },
  { key: 'showChapterWords', value: false, page: 'work', untouched: TOOLS },
  { key: 'textReplacements', value: { enabled: true, tools: true, rules: [{ find: 'words', replace: 'letters' }] }, page: 'work', untouched: TOOLS },
  { key: 'opportunisticBlurbs', value: true, page: 'work', untouched: TOOLS },
  { key: 'searchMarkedForLater', value: false, untouched: TOOLS },
  { key: 'rules', value: { ...RULES, filters: [...RULES.filters, { target: 'F', value: 'Hurt/Comfort', matcher: 'exact', behavior: 'highlight' }] }, untouched: TOOLS },
  { key: 'rules', value: { ...RULES, filters: [...RULES.filters, { target: 'F', value: 'Fluff', matcher: 'exact', behavior: 'hideFilter' }] }, page: 'work', untouched: TOOLS },
  { key: 'showOriginalTags', value: true, untouched: TOOLS },
  { key: 'hideShowReason', value: false, untouched: TOOLS },
  { key: 'hideShowMatchedValues', value: false, untouched: TOOLS },
  { key: 'hideCrossovers', value: { enabled: false, maxFandoms: 7 }, untouched: TOOLS },
  { key: 'autoExcludeHidden', value: true, untouched: TOOLS },
  { key: 'tagToolbar', value: false, untouched: COLLAPSED },
  { key: 'fandomToolbar', value: false, untouched: COLLAPSED },
  { key: 'hideAuthorToolbar', value: false, untouched: COLLAPSED },
  { key: 'markForLaterToolbar', value: false, untouched: COLLAPSED },
  { key: 'markForLaterToolbar', value: false, page: 'work', untouched: TOOLS },
  { key: 'openMenuOnClick', value: true, untouched: COLLAPSED },
  { key: 'contextMenusEnabled', value: false, untouched: COLLAPSED },
  { key: 'wordCountToolbar', value: OPTION_DEFAULTS.wordCountToolbar, untouched: TOOLBAR },
  { key: 'completionToolbar', value: false, untouched: TOOLBAR },
  { key: 'cacheStateButton', value: false, untouched: TOOLS },
]

describe('a change re-runs only what reads it, and undoes cleanly', { skip }, () => {
  let browser
  const tabs = {}

  before(async () => {
    ensureBuilt()
    browser = await launch(chromePath)
    for (const page of Object.keys(PAGES))
      tabs[page] = await loadPage(browser, page, SEED)
  }, { timeout: 180000 })

  after(async () => {
    await browser?.close()
  })

  test('both pages are drawn on', async () => {
    for (const tab of Object.values(tabs))
      assert.match(await drawn(tab), /AO3E/)
  })

  for (const { key, value, page = 'listing', untouched } of ROWS) {
    test(`${key} on the ${page} page`, async () => {
      const tab = tabs[page]
      await tab.bringToFront()
      const was = await stored(tab, `option.${key}`) ?? OPTION_DEFAULTS[key]
      const before = await drawn(tab)
      if (untouched)
        await tag(tab, untouched)
      await rerun(tab, () => writeOption(tab, key, value))
      try {
        if (untouched)
          assert.equal(await stillTagged(tab, untouched), true, `${untouched} was drawn again`)
        assert.equal(await drawn(tab), await drawnFresh(browser, tab, page))
      }
      finally {
        await rerun(tab, () => writeOption(tab, key, was))
      }
      assert.equal(await drawn(tab), before)
      if (untouched)
        assert.equal(await stillTagged(tab, untouched), true, `${untouched} was drawn again`)
    })
  }
})
