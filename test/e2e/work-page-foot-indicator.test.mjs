import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { after, before, describe, test } from 'node:test'

import { createDefaultMarks } from '../../src/common/workMarks.ts'
import { DIST, ensureBuilt, findChrome, installMock, launch } from './helpers.mjs'
import { WORK_URL, workPage } from './savedWorkPage.mjs'
import { menuRows, openMenu, rerun, settled } from './trackedPages.mjs'

const chromePath = findChrome()
const skip = chromePath ? false : 'Chrome not found (set CHROME_PATH to a Chrome/Chromium binary)'

const FOOT = '#feedback ul.actions'
const FOOT_INDICATOR = `${FOOT} .AO3E--indicators`

function seed() {
  return {
    'option.workMarks': { enabled: true, marks: createDefaultMarks() },
    'option.markForLaterToolbar': true,
  }
}

/**
 * The work's indicator, repeated beside the "Mark as Read" AO3 puts at the foot
 * of a work on your Marked for Later list — where you are when you finish it —
 * with the same menu the title opens.
 */
describe('the work indicator beside Mark as Read at the foot of a work', { skip }, () => {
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

  const open = async (body, store = seed()) => {
    const tab = await browser.newPage()
    await tab.setRequestInterception(true)
    tab.on('request', (req) => {
      if (req.url().startsWith('https://archiveofourown.org/'))
        void req.respond({ status: 200, contentType: 'text/html; charset=utf-8', body })
      else
        void req.abort()
    })
    await tab.evaluateOnNewDocument(installMock, store)
    await tab.goto(WORK_URL, { waitUntil: 'domcontentloaded' })
    await tab.addStyleTag({ content: css })
    await tab.addScriptTag({ content: js })
    await settled(tab)
    return tab
  }

  test('the Marked for Later clock sits right after the button', async () => {
    const tab = await open(workPage({ saved: true }))
    const shown = await tab.evaluate((selector) => {
      const indicator = document.querySelectorAll(selector)
      const button = document.querySelector('#feedback ul.actions form[action$="/mark_as_read"]')
      return {
        count: indicator.length,
        saved: !!indicator[0]?.querySelector('.AO3E--indicator--mark-saved'),
        afterButton: button?.nextElementSibling === indicator[0],
      }
    }, FOOT_INDICATOR)
    await tab.close()
    assert.equal(shown.count, 1)
    assert.ok(shown.saved, 'it is the Marked for Later clock')
    assert.ok(shown.afterButton, 'beside the button, on its line')
  })

  test('clicking it opens the title\'s menu', async () => {
    const tab = await open(workPage({ saved: true }))
    await openMenu(tab, () => tab.click(`${FOOT_INDICATOR} .AO3E--indicator`))
    const rows = await menuRows(tab)
    await tab.close()
    const does = rows.map(row => `${row.action} ${row.value}`)
    assert.ok(does.includes('mark favorite'), does.join(' | '))
    assert.ok(rows.some(row => row.action === 'unmark-for-later'), does.join(' | '))
  })

  test('the title keeps its own indicator', async () => {
    const tab = await open(workPage({ saved: true }))
    const title = await tab.evaluate(() =>
      !!document.querySelector('#workskin h2.title.heading .AO3E--indicators .AO3E--indicator--mark-saved'))
    await tab.close()
    assert.ok(title)
  })

  test('a work not on Marked for Later has nothing at the foot', async () => {
    const tab = await open(workPage({ saved: false }))
    const count = await tab.evaluate(selector => document.querySelectorAll(selector).length, FOOT_INDICATOR)
    await tab.close()
    assert.equal(count, 0)
  })

  test('a re-run leaves one indicator, not two', async () => {
    const store = seed()
    const tab = await open(workPage({ saved: true }), store)
    await rerun(tab, () => tab.evaluate(workMarks =>
      window.browser.storage.local.set({ 'option.workMarks': workMarks }), store['option.workMarks']))
    const count = await tab.evaluate(selector => document.querySelectorAll(selector).length, FOOT_INDICATOR)
    await tab.close()
    assert.equal(count, 1)
  })
})
