import assert from 'node:assert/strict'
import { after, before, describe, test } from 'node:test'

import { blurbKey } from '../../src/common/blurbRecord.ts'
import { LOADED_FROM } from '../../src/options_ui/model/blurbTest.ts'
import { ARCHIVE, mentions, skip, startOptions, stubArchive, until } from './optionsPage.mjs'

const KEY = 'cache.blurbTest'
const WRAPPER = '.AO3E--hide-works--wrapper'

const tags = names => names.map(name => ({ name }))

/** The work the test starts on: a hide rule's tag, a tag set's input, and kudos and hits for the ratio. */
const FIELDS = {
  workId: '4242',
  title: 'Tea for Two',
  authors: [{ userId: 'teapot', pseud: 'teapot' }],
  fandoms: tags(['Original Work']),
  rating: 'General Audiences',
  warnings: tags(['No Archive Warnings Apply']),
  categories: ['F/F'],
  relationships: tags(['Alice/Bea']),
  characters: tags(['Cake']),
  freeforms: tags(['Angst']),
  series: [],
  summaryHtml: '<p>A pot of tea.</p>',
  language: 'English',
  stats: { words: '1,000', chapters: '1/1', kudos: '50', hits: '1,000' },
  date: { epoch: 1767225600, display: '01 Jan 2026' },
}

const ANGST_HIDES = { target: 'tag', value: 'Angst', matcher: 'exact', behavior: 'hide' }
const CAKE_TO_DESSERT = { action: 'transform', inputs: ['Cake'], outputs: [{ name: 'Dessert', type: 'C' }] }

const seed = (extra = {}) => ({
  [KEY]: { v: 1, fields: FIELDS },
  'option.rules': { enabled: true, colors: {}, filters: [ANGST_HIDES] },
  'option.tagSets': { enabled: true, sets: [CAKE_TO_DESSERT] },
  'option.showKudosHitsRatio': true,
  ...extra,
})

const link = name => `<a class="tag" href="/tags/${encodeURIComponent(name)}/works">${name}</a>`

/** Work 5151's own page, part 2 of a series. */
const WORK_PAGE = `<!doctype html>
<html><head><meta charset="utf-8"><title>Steeped</title></head>
<body>
  <div id="main" class="works-show region">
    <dl class="work meta group">
      <dt class="rating tags">Rating:</dt><dd class="rating tags"><ul class="commas"><li>${link('Teen And Up Audiences')}</li></ul></dd>
      <dt class="warning tags">Warnings:</dt><dd class="warning tags"><ul class="commas"><li>${link('No Archive Warnings Apply')}</li></ul></dd>
      <dt class="fandom tags">Fandom:</dt><dd class="fandom tags"><ul class="commas"><li>${link('Original Work')}</li></ul></dd>
      <dt class="freeform tags">Additional Tags:</dt><dd class="freeform tags"><ul class="commas"><li>${link('Fluff')}</li></ul></dd>
      <dt class="language">Language:</dt><dd class="language">English</dd>
      <dt class="series">Series:</dt><dd class="series"><span class="series"><span class="position">Part 2 of <a href="/series/77">Teatime</a></span></span></dd>
      <dt class="stats">Stats:</dt><dd class="stats"><dl class="stats">
        <dt class="published">Published:</dt><dd class="published">2026-02-12</dd>
        <dt class="words">Words:</dt><dd class="words">2,500</dd>
        <dt class="chapters">Chapters:</dt><dd class="chapters">1/1</dd>
      </dl></dd>
    </dl>
    <div id="workskin">
      <div class="preface group">
        <h2 class="title heading">Steeped</h2>
        <h3 class="byline heading"><a rel="author" href="/users/kettle/pseuds/kettle">kettle</a></h3>
      </div>
    </div>
  </div>
</body></html>`

/** Work 6262's blurb as this browser keeps it. */
const KEPT_BLURB = `<li class="work blurb group" id="work_6262" role="article">
  <div class="header module"><h4 class="heading"><a href="/works/6262">Brewed</a>
    by <a rel="author" href="/users/mug/pseuds/mug">mug</a></h4>
    <h5 class="fandoms heading"><span class="landmark">Fandoms:</span> ${link('Original Work')}</h5></div>
  <dl class="stats"><dt class="words">Words:</dt><dd class="words">3,000</dd></dl>
</li>`

/**
 * Blurb display test, under Search: one work's blurb drawn as a listing draws
 * it, loaded from AO3 or from the blurbs this browser keeps, edited, and drawn
 * with the rules, tag sets and other settings each switched on or off. What's
 * checked is the stored test blurb and what the frame draws.
 */
describe('options UI — blurb display test', { skip }, () => {
  let session

  before(async () => {
    session = await startOptions()
  }, { timeout: 180000 })

  after(() => session?.close())

  /** Open the page on the section, with AO3 answered by `answer`; `archive` is the stand-in. */
  const open = async (extra, answer = () => 'fail') => {
    let archive
    const options = await session.open({
      seed: seed(extra),
      hash: '#blurb-display-test',
      viewport: { width: 1000, height: 900 },
      prepare: async (page) => {
        archive = await stubArchive(page, answer)
      },
    })
    return { options, archive }
  }

  /** The test blurb as the frame draws it, or null before it is drawn. */
  const drawn = async (options) => {
    const frame = await (await options.page.$('[data-blurb-test-frame]'))?.contentFrame()
    return frame?.evaluate((wrapper) => {
      const li = document.querySelector('[data-blurb-test-list] > li')
      return li && {
        text: li.textContent.replace(/\s+/g, ' ').trim(),
        collapsed: !!li.querySelector(wrapper),
        ratio: !!li.querySelector('.kudos-hits-ratio'),
      }
    }, WRAPPER) ?? null
  }

  const verdict = options => options.page.$eval('[data-verdict]', el => el.dataset.verdict)

  /** Wait until the drawn blurb passes `check`, and return it. */
  const drawnWhen = async (options, what, check) => {
    let blurb = null
    await until(what, async () => (blurb = await drawn(options)) !== null && check(blurb))
    return blurb
  }

  const flip = async (options, layer) => options.press(await options.page.$(`[data-layer="${layer}"]`))

  const load = async (options, address) => {
    const input = await options.page.$('[data-blurb-address]')
    await input.click({ clickCount: 3 })
    await input.type(address)
    await options.press(await options.action(options.page, 'load-blurb'))
  }

  test('a work loaded by its address on AO3 is kept, and drawn with its series', async () => {
    const { options, archive } = await open({}, url => /\/works\/5151\b/.test(url) ? { body: WORK_PAGE } : 'fail')
    await load(options, `${ARCHIVE}/works/5151/chapters/9`)
    await until('the loaded work to be kept', async () => (await options.stored(KEY))?.fields?.workId === '5151')

    const { fields } = await options.stored(KEY)
    assert.equal(fields.title, 'Steeped')
    assert.deepEqual(fields.authors.map(author => author.userId), ['kettle'])
    assert.deepEqual(fields.series.map(({ id, part }) => ({ id, part })), [{ id: '77', part: 2 }])
    assert.equal(fields.stats.words, '2,500')
    assert.deepEqual(archive.asked.map(url => new URL(url).pathname), ['/works/5151'])

    const blurb = await drawnWhen(options, 'the loaded work to be drawn', b => b.text.includes('Steeped'))
    assert.ok(blurb.text.includes('Teatime'), 'the series is drawn')
    const note = await options.text(await options.page.$('[data-load-note]'))
    assert.ok(mentions(note, LOADED_FROM.archive))
    assert.deepEqual(options.problems(), [])
  })

  test('a work this browser keeps the blurb of is loaded without asking AO3', async () => {
    const { options, archive } = await open({ [blurbKey('6262')]: { html: KEPT_BLURB } })
    await load(options, '6262')
    await until('the kept work to be stored', async () => (await options.stored(KEY))?.fields?.workId === '6262')
    assert.equal((await options.stored(KEY)).fields.title, 'Brewed')
    await archive.heard()
    assert.deepEqual(archive.asked, [])
    const note = await options.text(await options.page.$('[data-load-note]'))
    assert.ok(mentions(note, LOADED_FROM.cache))
  })

  test('rules, tag sets and the other settings each switch their own effect off', async () => {
    const { options } = await open()
    let blurb = await drawnWhen(options, 'the work to be drawn', () => true)
    assert.equal(await verdict(options), 'hide')
    assert.deepEqual([blurb.collapsed, blurb.text.includes('Dessert'), blurb.ratio], [true, true, true])

    await flip(options, 'rules')
    blurb = await drawnWhen(options, 'the rule to let the work be', b => !b.collapsed)
    assert.equal(await verdict(options), 'shown')
    assert.deepEqual([blurb.text.includes('Dessert'), blurb.ratio], [true, true])

    await flip(options, 'tagSets')
    blurb = await drawnWhen(options, 'the tag set to stop adding its tag', b => !b.text.includes('Dessert'))
    assert.deepEqual([blurb.collapsed, blurb.ratio], [false, true])

    await flip(options, 'settings')
    blurb = await drawnWhen(options, 'the ratio to go', b => !b.ratio)
    assert.equal(blurb.collapsed, false)

    await flip(options, 'rules')
    await drawnWhen(options, 'the rule to hide the work again', b => b.collapsed)
    assert.equal(await verdict(options), 'hide')
    assert.deepEqual(options.problems(), [])
  })

  test('a change to a setting is drawn at once', async () => {
    const { options } = await open({ 'option.rules': { enabled: false, colors: {}, filters: [ANGST_HIDES] } })
    await drawnWhen(options, 'the work to be drawn shown', b => !b.collapsed)
    assert.equal(await verdict(options), 'shown')
    await options.page.evaluate(() => window.browser.storage.local.set({ 'option.rules': { enabled: true, colors: {}, filters: [{ target: 'tag', value: 'Angst', matcher: 'exact', behavior: 'collapse' }] } }))
    await drawnWhen(options, 'the new rule to collapse the work', b => b.collapsed)
    assert.equal(await verdict(options), 'collapse')
  })

  test('an edited blurb is kept and drawn', async () => {
    const { options } = await open({ 'option.rules': { enabled: false, colors: {}, filters: [] } })
    await drawnWhen(options, 'the work to be drawn', () => true)
    const dialog = await options.openDialog(await options.action(options.page, 'edit-blurb'))

    const title = await dialog.$('[data-blurb-field="title"]')
    await title.click({ clickCount: 3 })
    await title.type('Coffee for Three')
    const freeforms = await dialog.$('[data-blurb-field="freeforms"]')
    await freeforms.click()
    await options.page.keyboard.press('End')
    await freeforms.type('\nFluff')
    await options.press(await options.action(dialog, 'save-blurb'))

    await until('the edit to be kept', async () => (await options.stored(KEY))?.fields?.title === 'Coffee for Three')
    const { fields } = await options.stored(KEY)
    assert.deepEqual(fields.freeforms.map(tag => tag.name), ['Angst', 'Fluff'])
    assert.equal(fields.workId, '4242')
    const blurb = await drawnWhen(options, 'the edit to be drawn', b => b.text.includes('Coffee for Three'))
    assert.ok(blurb.text.includes('Fluff'))
  })

  test('an edit with a problem can\'t be saved', async () => {
    const { options } = await open()
    const dialog = await options.openDialog(await options.action(options.page, 'edit-blurb'))
    const title = await dialog.$('[data-blurb-field="title"]')
    await title.click({ clickCount: 3 })
    await options.page.keyboard.press('Backspace')
    await until('the problem to show', async () => !!(await dialog.$('[data-blurb-problem]')))
    assert.equal(await (await options.action(dialog, 'save-blurb')).evaluate(el => el.disabled), true)
  })

  test('docked, the blurb stays at the foot of the window, still drawn', async () => {
    const { options } = await open()
    await drawnWhen(options, 'the work to be drawn', () => true)
    const dock = await options.action(options.page, 'dock-blurb')
    await options.press(dock)

    await until('the panel to dock', () => options.page.$eval('[data-blurb-test-panel]', el => el.hasAttribute('data-docked') && el.parentElement === document.body))
    const placed = await options.page.$eval('[data-blurb-test-panel]', (el) => {
      const box = el.getBoundingClientRect()
      return { position: getComputedStyle(el).position, bottom: Math.round(box.bottom), height: innerHeight }
    })
    assert.equal(placed.position, 'fixed')
    assert.equal(placed.bottom, placed.height)
    await drawnWhen(options, 'the docked blurb to be drawn', b => b.text.includes('Tea for Two'))

    await options.goTo('#instant-search-views')
    assert.equal(await options.page.$eval('[data-blurb-test-panel]', el => el.parentElement === document.body), true)

    await options.press(await options.action(options.page, 'dock-blurb'))
    await until('the panel to go back to its section', () => options.page.$eval('[data-blurb-test-panel]', el => !el.hasAttribute('data-docked') && !!el.closest('[data-blurb-test]')))
    await drawnWhen(options, 'the undocked blurb to be drawn', b => b.text.includes('Tea for Two'))
    assert.deepEqual(options.problems(), [])
  })

  test('with nothing stored, the section asks for a work', async () => {
    const { options } = await open({ [KEY]: null })
    assert.ok(await options.page.$('[data-blurb-empty]'))
    assert.equal(await options.page.$('[data-blurb-test-frame]'), null)
    assert.equal(await options.page.$('[data-action="edit-blurb"]'), null)
  })
})
