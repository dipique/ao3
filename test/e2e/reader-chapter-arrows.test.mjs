import assert from 'node:assert/strict'
import { after, before, describe, test } from 'node:test'

import { CHAPTER_NAV_ACTIONS, CHAPTER_NAV_LABELS } from '../../src/content_script/chapterNav.ts'
import { ensureBuilt, findChrome, launch, until } from './helpers.mjs'
import { openTab, visit } from './trackedPages.mjs'

const chromePath = findChrome()
const skip = chromePath ? false : 'Chrome not found (set CHROME_PATH to a Chrome/Chromium binary)'

const WORK_URL = 'https://archiveofourown.org/works/1'
const RIGHT_HANDLE = '.AO3E--reader-handle-right'
const LEFT_HANDLE = '.AO3E--reader-handle-left'
const WIDTH_KEY = 'ao3e:reader:widthRem'
const SEED = { 'option.readerMode': true }

const arrow = (handle, direction) => `${handle} [data-ao3e-action="${CHAPTER_NAV_ACTIONS[direction]}"]`

const chapter = n => `<div class="chapter" id="chapter-${n}"><h3 class="title">Chapter ${n}</h3>
  <div class="userstuff">${'<p>Some text.</p>'.repeat(120)}</div></div>`

const page = chapterCount => `<!doctype html>
<html><head><title>A work</title></head><body>
  <div id="main" class="works-show">
    <div id="workskin">
      <div class="preface group" style="height: 300px"><h2 class="title heading">A long one</h2></div>
      <div id="chapters">${Array.from({ length: chapterCount }, (_, i) => chapter(i + 1)).join('')}</div>
    </div>
    <div id="feedback" style="height: 400px"></div>
  </div>
</body></html>`

const ONE_SHOT = `<!doctype html>
<html><head><title>A work</title></head><body>
  <div id="main" class="works-show">
    <div id="workskin">
      <div class="preface group"><h2 class="title heading">A short one</h2></div>
      <div id="chapters"><div class="userstuff"><p>Some text.</p></div></div>
    </div>
  </div>
</body></html>`

describe('the reader handles step between chapters of a whole work', { skip }, () => {
  let browser

  before(async () => {
    ensureBuilt()
    browser = await launch(chromePath)
  }, { timeout: 180000 })

  after(async () => {
    await browser?.close()
  })

  const open = async (html) => {
    const tab = await openTab(browser, { seed: SEED, route: () => html })
    await visit(tab, WORK_URL)
    await tab.waitForSelector(RIGHT_HANDLE)
    return tab
  }

  const disabled = (tab, selector) => tab.$eval(selector, el => el.disabled)
  const chapterTop = (tab, n) => tab.$eval(`#chapter-${n}`, el => el.getBoundingClientRect().top)
  const press = (tab, selector) => tab.$eval(selector, el => el.click())

  const arrivedAt = async (tab, n) => {
    await until(`chapter ${n} at the top of the screen`, async () => Math.abs(await chapterTop(tab, n)) < 2)
  }

  test('each handle has both arrows, off where there is no chapter to go to', async () => {
    const tab = await open(page(3))
    try {
      for (const handle of [LEFT_HANDLE, RIGHT_HANDLE]) {
        assert.equal(await tab.$eval(arrow(handle, 'previous'), el => el.title), CHAPTER_NAV_LABELS.previous)
        assert.equal(await tab.$eval(arrow(handle, 'next'), el => el.title), CHAPTER_NAV_LABELS.next)
        assert.equal(await tab.$eval(arrow(handle, 'top'), el => el.title), CHAPTER_NAV_LABELS.top)
        assert.equal(await tab.$eval(arrow(handle, 'bottom'), el => el.title), CHAPTER_NAV_LABELS.bottom)
        assert.equal(await disabled(tab, arrow(handle, 'top')), true)
        assert.equal(await disabled(tab, arrow(handle, 'bottom')), false)
        assert.equal(await disabled(tab, arrow(handle, 'previous')), true)
        assert.equal(await disabled(tab, arrow(handle, 'next')), false)
      }

      await press(tab, arrow(RIGHT_HANDLE, 'next'))
      await arrivedAt(tab, 1)
      await press(tab, arrow(RIGHT_HANDLE, 'next'))
      await arrivedAt(tab, 2)
      await until('previous turning on', async () => !(await disabled(tab, arrow(LEFT_HANDLE, 'previous'))))

      await press(tab, arrow(LEFT_HANDLE, 'next'))
      await arrivedAt(tab, 3)
      await until('next turning off', async () => disabled(tab, arrow(RIGHT_HANDLE, 'next')))
      assert.equal(await disabled(tab, arrow(LEFT_HANDLE, 'next')), true)

      await press(tab, arrow(LEFT_HANDLE, 'previous'))
      await arrivedAt(tab, 2)
    }
    finally {
      await tab.close()
    }
  })

  test('the double arrows jump to the bottom and back to the top of the page', async () => {
    const tab = await open(page(3))
    try {
      const atBottom = () => tab.evaluate(() => Math.ceil(scrollY + innerHeight) >= document.documentElement.scrollHeight)
      await press(tab, arrow(RIGHT_HANDLE, 'bottom'))
      await until('the bottom of the page', atBottom)
      await until('bottom turning off', async () => disabled(tab, arrow(LEFT_HANDLE, 'bottom')))
      assert.equal(await disabled(tab, arrow(LEFT_HANDLE, 'top')), false)

      await press(tab, arrow(LEFT_HANDLE, 'top'))
      await until('the top of the page', async () => (await tab.evaluate(() => scrollY)) === 0)
      await until('top turning off', async () => disabled(tab, arrow(RIGHT_HANDLE, 'top')))
    }
    finally {
      await tab.close()
    }
  })

  test('clicking an arrow is not a drag: the saved width stays unset', async () => {
    const tab = await open(page(2))
    try {
      const { x, y } = await tab.$eval(arrow(RIGHT_HANDLE, 'next'), (el) => {
        const r = el.getBoundingClientRect()
        return { x: r.x + r.width / 2, y: r.y + r.height / 2 }
      })
      await tab.mouse.click(x, y)
      await arrivedAt(tab, 1)
      assert.equal(await tab.evaluate(key => localStorage.getItem(key), WIDTH_KEY), null)
    }
    finally {
      await tab.close()
    }
  })

  test('one chapter on the page: no arrows', async () => {
    for (const html of [page(1), ONE_SHOT]) {
      const tab = await open(html)
      try {
        assert.equal(await tab.$(`${RIGHT_HANDLE} button`), null)
      }
      finally {
        await tab.close()
      }
    }
  })
})
