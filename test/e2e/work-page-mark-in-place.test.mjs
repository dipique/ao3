import assert from 'node:assert/strict'
import { after, before, describe, test } from 'node:test'

import { createDefaultMarks, packIds, unpackIds } from '../../src/common/workMarks.ts'
import { ensureBuilt, findChrome, launch, until } from './helpers.mjs'
import { WORK_ID, WORK_URL, workPage } from './savedWorkPage.mjs'
import { toastTypes } from './toasts.mjs'
import { inject, openMenu, persistentMock, pickRow, stored } from './trackedPages.mjs'

const chromePath = findChrome()
const skip = chromePath ? false : 'Chrome not found (set CHROME_PATH to a Chrome/Chromium binary)'

const OFF = `/works/${WORK_ID}/mark_as_read`
const ON = `/works/${WORK_ID}/mark_for_later`
const ELSEWHERE = 'https://archiveofourown.org/elsewhere'
const TEXT = '<p>A paragraph.</p>'.repeat(200)
const TITLE_INDICATOR = '#workskin h2.title.heading .AO3E--indicator'
const FOOT_INDICATOR = '#feedback .AO3E--indicator'

/**
 * A work rated, or put on Marked for Later or taken off it, from our own
 * controls on its page: AO3 is told in the background, so the reader keeps
 * their place, and AO3's own buttons are left saying what a reload would.
 */
describe('Marked for Later changed from a work\'s own page', { skip }, () => {
  let browser

  before(async () => {
    ensureBuilt()
    browser = await launch(chromePath)
  }, { timeout: 180000 })

  after(async () => {
    await browser?.close()
  })

  /**
   * The work's page, scrolled down, with AO3's answer to a mark request given
   * by `answer(req)`. `posts` collects each request's path and body.
   */
  const open = async ({ saved, read = [], answer = req => req.respond({ status: 200, contentType: 'text/html', body: workPage({ saved: !saved }) }) }) => {
    const marks = createDefaultMarks()
    for (const id of read)
      marks[id].items = packIds([WORK_ID])
    const seed = {
      'option.workMarks': { enabled: true, marks },
      'option.markForLaterToolbar': true,
      'cache.markedForLater': { userId: 'me', ids: packIds(saved ? [WORK_ID] : []), caughtUpAt: 0 },
    }
    const tab = await browser.newPage()
    const posts = []
    await tab.setRequestInterception(true)
    tab.on('request', (req) => {
      const url = new URL(req.url())
      if (url.origin !== 'https://archiveofourown.org')
        return void req.abort()
      if (req.method() === 'POST') {
        posts.push({ path: url.pathname, body: req.postData() ?? '' })
        return void answer(req)
      }
      void req.respond({ status: 200, contentType: 'text/html; charset=utf-8', body: url.pathname === '/elsewhere' ? '<!doctype html><title>Elsewhere</title>' : workPage({ saved, text: TEXT }) })
    })
    await tab.evaluateOnNewDocument(persistentMock(seed))
    await tab.goto(WORK_URL, { waitUntil: 'domcontentloaded' })
    await inject(tab)
    await tab.evaluate(() => {
      window.__samePage = true
    })
    return { tab, posts }
  }

  /** What AO3's own buttons on the page say, and whether the page is the one opened. */
  const page = tab => tab.evaluate(() => {
    const foot = document.querySelector('#feedback form.button_to')
    const top = document.querySelector('li.mark form.button_to')
    return {
      samePage: window.__samePage === true,
      top: top.getAttribute('action'),
      topToken: top.querySelector('[name="authenticity_token"]').value,
      foot: !!foot && foot.getClientRects().length > 0,
    }
  })
  const settledAs = (tab, top) => until(`AO3's button to say ${top}`, async () => (await page(tab)).top === top)
  const carries = async (tab, markId) => unpackIds((await stored(tab, 'option.workMarks')).marks[markId].items ?? '').has(WORK_ID)
  const indexed = async tab => unpackIds((await stored(tab, 'cache.markedForLater')).ids).has(WORK_ID)
  const choose = async (tab, at, ...row) => {
    await openMenu(tab, () => tab.$eval(at, el => el.click()))
    assert.ok(await pickRow(tab, ...row))
  }

  test('rating a saved work takes it off the list where the reader is, and AO3\'s buttons follow', async () => {
    const { tab, posts } = await open({ saved: true })
    try {
      await tab.evaluate(() => window.scrollTo(0, 1500))
      const at = await tab.evaluate(() => window.scrollY)
      assert.ok(at > 0, 'the page scrolls')
      await choose(tab, FOOT_INDICATOR, 'mark', 'favorite')
      await settledAs(tab, ON)
      assert.deepEqual(await page(tab), { samePage: true, top: ON, topToken: 'page-token', foot: false })
      assert.equal(await tab.evaluate(() => window.scrollY), at)
      assert.deepEqual(posts.map(post => post.path), [OFF])
      assert.match(posts[0].body, /_method=patch/)
      assert.ok(await carries(tab, 'favorite'))
      assert.ok(!await carries(tab, 'read'), 'not flattened to plain read')
      assert.ok(!await indexed(tab))
    }
    finally {
      await tab.close()
    }
  })

  test('taking a work off the list leaves its marks alone, and putting it back brings both buttons back', async () => {
    const { tab, posts } = await open({ saved: true })
    try {
      await choose(tab, TITLE_INDICATOR, 'unmark-for-later')
      await settledAs(tab, ON)
      assert.ok(!await carries(tab, 'read'))
      assert.equal((await page(tab)).foot, false)

      await openMenu(tab, () => tab.$eval('#workskin h2.title.heading', el => el.click()))
      assert.ok(await pickRow(tab, 'mark-for-later'))
      await settledAs(tab, OFF)
      assert.deepEqual(await page(tab), { samePage: true, top: OFF, topToken: 'page-token', foot: true })
      assert.deepEqual(posts.map(post => post.path), [OFF, ON])
      assert.ok(await indexed(tab))
    }
    finally {
      await tab.close()
    }
  })

  test('saving a work for later clears its read mark', async () => {
    const { tab, posts } = await open({ saved: false, read: ['favorite'] })
    try {
      await choose(tab, TITLE_INDICATOR, 'mark-for-later')
      await settledAs(tab, OFF)
      assert.equal((await page(tab)).samePage, true)
      assert.deepEqual(posts.map(post => post.path), [ON])
      await until('the read mark to be cleared', async () => !await carries(tab, 'favorite'))
    }
    finally {
      await tab.close()
    }
  })

  test('refused by AO3, the rating is kept and the buttons still offer to take it off', async () => {
    const { tab, posts } = await open({ saved: true, answer: req => req.respond({ status: 503, body: '' }) })
    try {
      await choose(tab, FOOT_INDICATOR, 'mark', 'favorite')
      await until('the reader to be told', async () => (await toastTypes(tab)).includes('error'))
      assert.equal(posts.length, 1)
      assert.deepEqual(await page(tab), { samePage: true, top: OFF, topToken: 'form-token', foot: true })
      assert.ok(await carries(tab, 'favorite'))
      assert.ok(await indexed(tab))
    }
    finally {
      await tab.close()
    }
  })

  test('leaving before AO3 answers, listings know the work is off the list', async () => {
    let held
    const { tab } = await open({ saved: true, answer: (req) => {
      held = req
    } })
    try {
      await choose(tab, FOOT_INDICATOR, 'mark', 'favorite')
      await until('AO3 to be asked', () => held !== undefined)
      assert.ok(await indexed(tab), 'not known to be off yet')
      await tab.goto(ELSEWHERE, { waitUntil: 'domcontentloaded' })
      await until('the index to have it off', async () => !await indexed(tab))
      await held.respond({ status: 200, contentType: 'text/html', body: '' }).catch(() => {})
    }
    finally {
      await tab.close()
    }
  })

  test('saving a work for later and leaving before AO3 answers still clears its read mark', async () => {
    let held
    const { tab } = await open({ saved: false, read: ['favorite'], answer: (req) => {
      held = req
    } })
    try {
      await choose(tab, TITLE_INDICATOR, 'mark-for-later')
      await until('AO3 to be asked', () => held !== undefined)
      await tab.goto(ELSEWHERE, { waitUntil: 'domcontentloaded' })
      await until('the read mark to be cleared', async () => !await carries(tab, 'favorite'))
      assert.ok(await indexed(tab))
      await held.respond({ status: 200, contentType: 'text/html', body: '' }).catch(() => {})
    }
    finally {
      await tab.close()
    }
  })

  test('AO3\'s own button, once corrected, still reloads and is recorded', async () => {
    const { tab, posts } = await open({ saved: true })
    try {
      await choose(tab, FOOT_INDICATOR, 'mark', 'favorite')
      await settledAs(tab, ON)
      await Promise.all([tab.waitForNavigation({ waitUntil: 'domcontentloaded' }), tab.click('li.mark button')])
      assert.deepEqual(posts.map(post => post.path), [OFF, ON])
      assert.match(posts[1].body, /authenticity_token=page-token/)
      assert.ok(await indexed(tab))
      assert.ok(!await carries(tab, 'favorite'))
    }
    finally {
      await tab.close()
    }
  })
})
