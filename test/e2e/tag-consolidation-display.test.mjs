import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { after, before, describe, test } from 'node:test'

import { tagUrlFromName } from '../../src/common/data.ts'
import { tagSetHover } from '../../src/common/tagSets.ts'
import { scoreHover } from '../../src/common/workScore.ts'
import { DIST, ensureBuilt, findChrome, installMock, launch } from './helpers.mjs'
import { rerun, settled, viewDrawn } from './trackedPages.mjs'

const chromePath = findChrome()
const skip = chromePath ? false : 'Chrome not found (set CHROME_PATH to a Chrome/Chromium binary)'

const ARCHIVE = 'https://archiveofourown.org'

/**
 * "Blood" stands for "Blood & Violence" and "Gore"; "Violence" for "Blood &
 * Violence" too, so that tag splits in two; "Fluff" for "Fluffy"; "Marvel"
 * for two fandoms.
 */
const consolidate = (prime, synonyms) => ({ action: 'consolidate', inputs: synonyms, outputs: [{ name: prime }] })
const CONSOLIDATION = {
  enabled: true,
  sets: [
    consolidate('Blood', ['Blood & Violence', 'Gore']),
    consolidate('Violence', ['Blood & Violence']),
    consolidate('Fluff', ['Fluffy']),
    consolidate('Marvel', ['The Avengers', 'Iron Man']),
  ],
}

/** The hover on a tag a set put in place of the work's `originals`. */
const originalTagsHover = (name, originals) => tagSetHover({ name, originals })

const SEED = { 'option.tagSets': CONSOLIDATION }

const link = (name, id) => `<a class="tag"${id ? ` id="${id}"` : ''} href="${ARCHIVE}/tags/${encodeURIComponent(name)}/works">${name}</a>`

/**
 * A blurb with a split tag, a synonym whose prime is absent, and a prime with
 * no synonyms on the work; a work page whose prime is present beside one of
 * its synonyms.
 */
const PAGE = `
<div id="main">
  <ol class="work index group">
    <li class="blurb work" id="blurb">
      <h4 class="heading"><a href="${ARCHIVE}/works/1">A work</a></h4>
      <h5 class="fandoms heading"><span class="landmark">Fandoms:</span>${link('Some Fandom')}</h5>
      <ul class="tags commas">
        <li class="characters" id="b-alice">${link('Alice')}</li>
        <li class="freeforms" id="b-bv">${link('Blood & Violence')}</li>
        <li class="freeforms" id="b-fluffy">${link('Fluffy')}</li>
      </ul>
    </li>
    <li class="blurb work" id="blurb-fandoms">
      <h4 class="heading"><a href="${ARCHIVE}/works/3">A crossover</a></h4>
      <h5 class="fandoms heading"><span class="landmark">Fandoms:</span> ${link('The Avengers')}, ${link('Other Fandom')}, ${link('Iron Man')}
        &nbsp;</h5>
    </li>
    <li class="blurb work" id="blurb-fandom-prime">
      <h4 class="heading"><a href="${ARCHIVE}/works/4">Another crossover</a></h4>
      <h5 class="fandoms heading"><span class="landmark">Fandoms:</span> ${link('Iron Man')}, ${link('Marvel')}
        &nbsp;</h5>
    </li>
    <li class="blurb work" id="blurb-plain">
      <h4 class="heading"><a href="${ARCHIVE}/works/2">Another work</a></h4>
      <ul class="tags commas"><li class="freeforms">${link('Blood', 'p-blood')}</li></ul>
    </li>
  </ol>

  <dl class="work meta group">
    <dd class="freeform tags">
      <ul class="commas">
        <li id="w-gore">${link('Gore')}</li>
        <li>${link('Blood', 'w-blood')}</li>
      </ul>
    </dd>
  </dl>
</div>
`

describe('tag consolidation on AO3\'s pages', { skip }, () => {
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
    await page.evaluate((html) => {
      document.body.innerHTML = html
    }, PAGE)
    await page.addStyleTag({ content: css })
    await page.addScriptTag({ content: js })
    await settled(page)
  }, { timeout: 180000 })

  after(async () => {
    await browser?.close()
  })

  /** The tags a list shows, each with its link and hover text. */
  const shown = list => page.evaluate(sel => [...document.querySelectorAll(`${sel} a.tag`)]
    .filter(a => getComputedStyle(a.closest('li') ?? a).display !== 'none')
    .map(a => ({ name: a.textContent, href: a.href, title: a.getAttribute('title') })), list)

  test('a blurb hides each synonym and shows its primes in its place, a split tag as both', async () => {
    assert.deepEqual(await shown('#blurb ul.tags'), [
      { name: 'Alice', href: `${ARCHIVE}/tags/Alice/works`, title: null },
      { name: 'Blood', href: `${ARCHIVE}${tagUrlFromName('Blood')}`, title: originalTagsHover('Blood', ['Blood & Violence']) },
      { name: 'Violence', href: `${ARCHIVE}${tagUrlFromName('Violence')}`, title: originalTagsHover('Violence', ['Blood & Violence']) },
      { name: 'Fluff', href: `${ARCHIVE}${tagUrlFromName('Fluff')}`, title: originalTagsHover('Fluff', ['Fluffy']) },
    ])
  })

  /** A fandom heading's text as it is laid out: `innerText`, since what's hidden is left out by layout. */
  // eslint-disable-next-line unicorn/prefer-dom-node-text-content
  const headingText = id => page.evaluate(sel => document.querySelector(`#${sel} h5.fandoms`).innerText.replace(/\s+/g, ' ').trim(), id)

  test('a fandom heading keeps its commas between the fandoms that show', async () => {
    assert.equal(await headingText('blurb-fandoms'), 'Fandoms: Marvel, Other Fandom')
    assert.equal(await headingText('blurb-fandom-prime'), 'Fandoms: Marvel')
  })

  test('a prime alone on its work has no hover text', async () => {
    assert.deepEqual(await shown('#blurb-plain ul.tags'), [{ name: 'Blood', href: `${ARCHIVE}/tags/Blood/works`, title: null }])
  })

  test('a work page keeps its own prime, naming the synonym it replaced', async () => {
    assert.deepEqual(await shown('dl.work.meta'), [
      { name: 'Blood', href: `${ARCHIVE}/tags/Blood/works`, title: originalTagsHover('Blood', ['Gore', 'Blood']) },
    ])
  })

  test('switching consolidation off puts AO3\'s markup back', async () => {
    await rerun(page, () => page.evaluate(setting =>
      window.browser.storage.local.set({ 'option.tagSets': { ...setting, enabled: false } }), CONSOLIDATION))
    assert.deepEqual((await shown('#blurb ul.tags')).map(tag => [tag.name, tag.title]), [
      ['Alice', null],
      ['Blood & Violence', null],
      ['Fluffy', null],
    ])
    assert.deepEqual((await shown('dl.work.meta')).map(tag => [tag.name, tag.title]), [['Gore', null], ['Blood', null]])
    assert.equal(await page.evaluate(() => document.querySelectorAll('[class*="AO3E--hidden"], [data-ao3e-hover-original]').length), 0)
    assert.equal(await headingText('blurb-fandoms'), 'Fandoms: The Avengers, Other Fandom, Iron Man')
  })
})

const TAG_URL = `${ARCHIVE}/tags/marriage%20problems`

function viewBlurb(id, title, tags) {
  return `
    <li class="work blurb group" id="work_${id}">
      <div class="header module">
        <h4 class="heading"><a href="/works/${id}">${title}</a> by <a rel="author" href="/users/s/pseuds/s">s</a></h4>
        <h5 class="fandoms heading"><a class="tag" href="/tags/A%20Fandom/works">A Fandom</a></h5>
      </div>
      <ul class="tags commas">${['marriage problems', ...tags].map(t => `<li class="freeforms"><a class="tag" href="/tags/${encodeURIComponent(t)}/works">${t}</a></li>`).join('')}</ul>
      <dl class="stats"><dt class="words">Words:</dt><dd class="words">1,000</dd><dt class="chapters">Chapters:</dt><dd class="chapters">1/1</dd></dl>
    </li>`
}

const TAG_PAGE = `<!doctype html>
<html><head><meta charset="utf-8"><title>marriage problems</title></head>
<body class="logged-in">
  <div id="header"><ul class="user navigation actions"><li><a href="/users/me/preferences">Preferences</a></li></ul></div>
  <div id="main" class="tags-show region">
    <div class="tag home profile">
      <div class="primary header module"><h2 class="heading">marriage problems</h2></div>
      <p>This tag belongs to the Additional Tags Category.</p>
      <p>This tag has not been marked common and can&#39;t be filtered on (yet).</p>
      <div class="work listbox group">
        <h3 class="heading">Works which have used it as a tag:</h3>
        <ul class="index group">
          ${viewBlurb(1, 'Gory', ['Gore'])}
          ${viewBlurb(2, 'Bloody', ['Blood & Violence'])}
        </ul>
      </div>
    </div>
  </div>
</body></html>`

/** The tag page's search view, opened in a fresh browser with storage seeded from `seed`. */
async function openTagView(seed) {
  ensureBuilt()
  const css = await readFile(join(DIST, 'content_script', 'content_script.css'), 'utf8')
  const js = await readFile(join(DIST, 'content_script', 'content_script.js'), 'utf8')
  const browser = await launch(chromePath)
  const page = await browser.newPage()
  await page.setViewport({ width: 1280, height: 900 })
  await page.setRequestInterception(true)
  page.on('request', (req) => {
    if (!req.url().startsWith(`${ARCHIVE}/`))
      return void req.abort()
    void req.respond({ status: 200, contentType: 'text/html; charset=utf-8', body: TAG_PAGE })
  })
  await page.evaluateOnNewDocument(installMock, { ...seed, 'option.searchTagWorks': true })
  await page.goto(TAG_URL, { waitUntil: 'domcontentloaded' })
  await page.addStyleTag({ content: css })
  await page.addScriptTag({ content: js })
  await settled(page)
  await page.click('.AO3E--search-tag-works--link')
  await viewDrawn(page)
  return { browser, page }
}

describe('tag consolidation in a search view', { skip }, () => {
  let browser
  let page

  before(async () => {
    ({ browser, page } = await openTagView({ ...SEED, 'option.tagToolbar': true }))
  }, { timeout: 180000 })

  after(async () => {
    await browser?.close()
  })

  test('the facets list each prime once, and no synonym', async () => {
    const rows = await page.evaluate(() =>
      [...document.querySelectorAll('.AO3E--search-view--group[data-ao3e-facet="freeforms"] .AO3E--search-view--row')]
        .map(row => [row.querySelector('.AO3E--search-view--row-name')?.textContent?.trim(), Number(row.querySelector('.AO3E--search-view--row-count')?.textContent)]))
    assert.deepEqual(rows.sort(), [['Blood', 2], ['Violence', 1], ['marriage problems', 2]])
  })

  test('the view\'s blurbs show the primes in place of their synonyms', async () => {
    const tags = await page.evaluate(() =>
      [...document.querySelectorAll('.AO3E--search-view--results > li.blurb')].map(li =>
        [...li.querySelectorAll('ul.tags a.tag')]
          .filter(a => getComputedStyle(a.closest('li')).display !== 'none')
          .map(a => a.textContent)))
    assert.deepEqual(tags, [['marriage problems', 'Blood'], ['marriage problems', 'Blood', 'Violence']])
  })

  test('a prime inserted in a view blurb opens the tag menu, as any tag does', async () => {
    const triggers = await page.evaluate(() =>
      [...document.querySelectorAll('.AO3E--search-view--results > li.blurb ul.tags a.tag')]
        .filter(a => a.closest('.AO3E--tag-set-added'))
        .map(a => [a.textContent, a.classList.contains('AO3E--menu-trigger')]))
    assert.deepEqual(triggers, [['Blood', true], ['Blood', true], ['Violence', true]])
  })
})

/**
 * Scores in a live search view: "Blood" highlighted at priority 2 is worth 3
 * to both works, through their synonyms; "Violence" collapsed at priority 0
 * takes 1 from the work split into both.
 */
describe('work scores in a search view', { skip }, () => {
  let browser
  let page

  before(async () => {
    ({ browser, page } = await openTagView({
      ...SEED,
      'option.rules': {
        enabled: true,
        colors: {},
        filters: [
          { target: 'tag', value: 'Blood', matcher: 'exact', behavior: 'highlight', priority: 2 },
          { target: 'tag', value: 'Violence', matcher: 'exact', behavior: 'collapse' },
        ],
      },
    }))
  }, { timeout: 180000 })

  after(async () => {
    await browser?.close()
  })

  const order = () => page.evaluate(() =>
    [...document.querySelectorAll('.AO3E--search-view--results > li.blurb:not(.AO3E--search-view--hidden)')].map(li => li.id))

  test('the Score sort orders works by their points, either way', async () => {
    await page.$$eval('select', (selects) => {
      const sort = selects.find(select => select.querySelector('option[value="score"]'))
      sort.value = 'score'
      sort.dispatchEvent(new Event('change'))
    })
    await page.waitForFunction(() => document.querySelector('.AO3E--search-view--results > li.blurb')?.id === 'work_2')
    assert.deepEqual(await order(), ['work_2', 'work_1'])
    await page.click('.AO3E--search-view--dir')
    await page.waitForFunction(() => document.querySelector('.AO3E--search-view--results > li.blurb:not(.AO3E--search-view--hidden)')?.id === 'work_1')
    assert.deepEqual(await order(), ['work_1', 'work_2'])
  })

  test('hovering a title shows the score of its work', async () => {
    const titles = await page.evaluate(() => Object.fromEntries(
      [...document.querySelectorAll('.AO3E--search-view--results > li.blurb')].map(li => [li.id, li.querySelector('h4.heading a[href*="/works/"]').title]),
    ))
    assert.deepEqual(titles, { work_1: scoreHover(3), work_2: scoreHover(2) })
  })
})
