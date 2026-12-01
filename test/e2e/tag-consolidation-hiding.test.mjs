import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { after, before, describe, test } from 'node:test'

import { DIST, ensureBuilt, findChrome, installMock, launch } from './helpers.mjs'
import { settled } from './trackedPages.mjs'

const chromePath = findChrome()
const skip = chromePath ? false : 'Chrome not found (set CHROME_PATH to a Chrome/Chromium binary)'

/**
 * Two sets: "Blood" stands for "Blood & Violence" and "Gore", "Fluff" for
 * "Fluffy". A hide rule on the prime "Blood" reaches works carrying only its
 * synonyms; a hide rule on the synonym "Fluffy" reaches nothing.
 */
const SEED = {
  'option.autoExcludeHidden': true,
  'option.tagSets': {
    enabled: true,
    sets: [
      { action: 'consolidate', inputs: ['Blood & Violence', 'Gore'], outputs: [{ name: 'Blood' }] },
      { action: 'consolidate', inputs: ['Fluffy'], outputs: [{ name: 'Fluff' }] },
    ],
  },
  'option.rules': {
    enabled: true,
    colors: {},
    filters: [
      { target: 'F', value: 'Blood', matcher: 'exact', behavior: 'hide' },
      { target: 'F', value: 'Fluffy', matcher: 'exact', behavior: 'hide' },
    ],
  },
}

const tagLink = t => `<a class="tag" href="https://archiveofourown.org/tags/${encodeURIComponent(t)}/works">${t}</a>`

function blurb(id, title, tags) {
  return `
    <li class="work blurb group" id="work_${id}">
      <div class="header module">
        <ul class="required-tags"><li><span class="rating">General Audiences</span></li></ul>
        <h4 class="heading">
          <a href="https://archiveofourown.org/works/${id}">${title}</a> by
          <a rel="author" href="https://archiveofourown.org/users/s/pseuds/s">s</a>
        </h4>
        <h5 class="fandoms heading"><span class="landmark">Fandoms:</span> ${tagLink('A Fandom')}</h5>
      </div>
      <ul class="tags commas">${tags.map(t => `<li class="freeforms">${tagLink(t)}</li>`).join('')}</ul>
    </li>`
}

const PAGE = `
<div id="main">
  <ol class="work index group">
    ${blurb(1, 'Only a synonym', ['Blood & Violence'])}
    ${blurb(2, 'The other synonym', ['Gore', 'Angst'])}
    ${blurb(3, 'A synonym with a rule of its own', ['Fluffy'])}
    ${blurb(4, 'Nothing to do with it', ['Angst'])}
  </ol>
  <form id="work-filters" action="/tags/x/works">
    <dd><input id="work_search_other_tag_names" name="work_search[other_tag_names]" type="text" value=""></dd>
    <dd><input id="work_search_excluded_tag_names" name="work_search[excluded_tag_names]" type="text" value=""></dd>
  </form>
</div>
`

describe('tag consolidation before the rules', { skip }, () => {
  let browser
  let page

  before(async () => {
    ensureBuilt()
    const js = await readFile(join(DIST, 'content_script', 'content_script.js'), 'utf8')
    browser = await launch(chromePath)
    page = await browser.newPage()
    await page.goto('about:blank')
    await page.evaluate(installMock, SEED)
    await page.evaluate((body) => {
      document.body.innerHTML = body
    }, PAGE)
    await page.addScriptTag({ content: js })
    await settled(page)
  }, { timeout: 180000 })

  after(async () => {
    await browser?.close()
  })

  const hidden = () => page.evaluate(() => [1, 2, 3, 4].filter(id => document.getElementById(`work_${id}`).hidden))

  test('a rule on the prime hides works carrying only its synonyms, and a rule on a synonym hides nothing', async () => {
    assert.deepEqual(await hidden(), [1, 2])
  })

  test('excluding a prime from AO3\'s search names it and every synonym, once', async () => {
    const excluded = await page.evaluate(() =>
      document.getElementById('work_search_excluded_tag_names').value.split(',').map(name => name.trim()).filter(Boolean))
    assert.deepEqual(excluded, ['Blood', 'Blood & Violence', 'Gore'])
  })
})
