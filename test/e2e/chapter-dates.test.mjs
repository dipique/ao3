import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { after, before, describe, test } from 'node:test'

import { DIST, ensureBuilt, findChrome, installMock, launch, until } from './helpers.mjs'

const chromePath = findChrome()
const skip = chromePath ? false : 'Chrome not found (set CHROME_PATH to a Chrome/Chromium binary)'

const WORK_ID = '79362971'
const WORK_URL = `https://archiveofourown.org/works/${WORK_ID}`
const INDEX_URL = `${WORK_URL}/navigate`
const DATES = ['2020-01-01', '2020-02-01']
const DRAWN = 'dd.published'

/** A work page in AO3's shape, showing `chapters` chapters of the work at once. */
function workPage(chapters) {
  const chapter = number => `
      <div class="chapter" id="chapter-${number}">
        <div class="chapter preface group" role="complementary"><h3 class="title">Chapter ${number}</h3></div>
        <div class="userstuff module" role="article"><p>The text of chapter ${number}.</p></div>
      </div>`
  return `<!doctype html>
<html><head><meta charset="utf-8"><title>A work</title></head><body class="logged-in">
  <div id="main" class="works-show">
    <div id="workskin">
      <div class="preface group"><h2 class="title heading">A work in chapters</h2></div>
      <div id="chapters">${Array.from({ length: chapters }, (_, at) => chapter(at + 1)).join('')}
      </div>
    </div>
  </div>
</body></html>`
}

/** The work's chapter index in AO3's shape: each chapter with the date it was published. */
function chapterIndex(dates) {
  const rows = dates.map((date, at) => `<li><a href="/works/${WORK_ID}/chapters/${at + 1}">${at + 1}. Chapter ${at + 1}</a> <span class="datetime">(${date})</span></li>`)
  return `<!doctype html>
<html><head><meta charset="utf-8"><title>Chapter Index</title></head><body class="logged-in">
  <div id="main" class="works-navigate"><ol class="chapter index group" role="navigation">${rows.join('')}</ol></div>
</body></html>`
}

/**
 * The date each chapter was published, shown with the chapter: read from the
 * work's chapter index once, and kept under a storage key of the work's own.
 */
describe('chapter dates on a work page', { skip }, () => {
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

  /**
   * The work's page of two chapters over `store`, once each chapter shows a
   * date, with how many times its chapter index was asked for.
   */
  const open = async (store) => {
    const tab = await browser.newPage()
    const asked = { index: 0 }
    await tab.setRequestInterception(true)
    tab.on('request', (req) => {
      if (req.url() === INDEX_URL) {
        asked.index++
        void req.respond({ status: 200, contentType: 'text/html; charset=utf-8', body: chapterIndex(DATES) })
      }
      else if (req.url().startsWith('https://archiveofourown.org/')) {
        void req.respond({ status: 200, contentType: 'text/html; charset=utf-8', body: workPage(2) })
      }
      else {
        void req.abort()
      }
    })
    await tab.evaluateOnNewDocument(installMock, { 'option.showChapterDate': true, ...store })
    await tab.goto(WORK_URL, { waitUntil: 'domcontentloaded' })
    await tab.addStyleTag({ content: css })
    await tab.addScriptTag({ content: js })
    await until('each chapter to show its date', () => tab.evaluate(drawn => document.querySelectorAll(drawn).length === 2, DRAWN))
    return { tab, asked }
  }

  /** What the page shows and what it holds: the dates drawn, the keys of chapter dates stored, and those it wrote. */
  const state = tab => tab.evaluate((drawn) => {
    const dated = key => key.toLowerCase().includes('chapterdates')
    return window.browser.storage.local.get(null).then(stored => ({
      drawn: [...document.querySelectorAll(drawn)].map(el => el.textContent),
      stored: Object.fromEntries(Object.entries(stored).filter(([key]) => dated(key))),
      written: window.__writes.flatMap(write => Object.keys(write)).filter(dated),
    }))
  }, DRAWN)

  test('a work with no dates stored has them read from its chapter index and stored under a key of its own', async () => {
    const { tab, asked } = await open({ 'chapterDates.1': ['2019-09-09'] })
    try {
      const { drawn, stored } = await state(tab)
      assert.deepEqual(drawn, DATES)
      assert.deepEqual(stored, { 'chapterDates.1': ['2019-09-09'], [`chapterDates.${WORK_ID}`]: DATES }, 'beside another work\'s, which is left as it was')
      assert.equal(asked.index, 1)
    }
    finally {
      await tab.close()
    }
  })

  for (const [where, key, value] of [
    ['under the work\'s key', `chapterDates.${WORK_ID}`, ['2021-03-04', '2021-04-05']],
    ['in the one value an older build kept every work\'s in', 'cache.chapterDates', { [WORK_ID]: ['2021-03-04', '2021-04-05'] }],
  ]) {
    test(`dates stored ${where} are shown without the index being read, and nothing is written`, async () => {
      const { tab, asked } = await open({ [key]: value })
      try {
        const { drawn, stored, written } = await state(tab)
        assert.deepEqual(drawn, ['2021-03-04', '2021-04-05'])
        assert.deepEqual(stored, { [key]: value })
        assert.deepEqual(written, [])
        assert.equal(asked.index, 0)
      }
      finally {
        await tab.close()
      }
    })
  }

  test('stored dates that lack one of the work\'s chapters are read again and stored over', async () => {
    const { tab, asked } = await open({ [`chapterDates.${WORK_ID}`]: ['2018-08-08'] })
    try {
      const { drawn, stored } = await state(tab)
      assert.deepEqual(drawn, DATES)
      assert.deepEqual(stored, { [`chapterDates.${WORK_ID}`]: DATES })
      assert.equal(asked.index, 1)
    }
    finally {
      await tab.close()
    }
  })
})
