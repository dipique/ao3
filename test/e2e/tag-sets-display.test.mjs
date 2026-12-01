import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { after, before, describe, test } from 'node:test'

import { tagUrlFromName } from '../../src/common/data.ts'
import { tagSetHover } from '../../src/common/tagSets.ts'
import { DIST, ensureBuilt, findChrome, installMock, launch } from './helpers.mjs'
import { rerun, settled } from './trackedPages.mjs'

const chromePath = findChrome()
const skip = chromePath ? false : 'Chrome not found (set CHROME_PATH to a Chrome/Chromium binary)'

const ARCHIVE = 'https://archiveofourown.org'

/**
 * "Harry/Draco" is deconstructed into two characters, a group the work has no
 * tag of, and an additional tag, a group it has; "Alice" and "Bob" together
 * add the relationship "Alice/Bob"; "Cake" adds the character "Dessert".
 */
const TAG_SETS = {
  enabled: true,
  sets: [
    {
      action: 'deconstruct',
      inputs: ['Harry/Draco'],
      outputs: [{ name: 'Harry Potter', type: 'C' }, { name: 'Draco Malfoy', type: 'C' }, { name: 'Rivals', type: 'F' }],
    },
    { action: 'transform', inputs: ['Alice', 'Bob'], outputs: [{ name: 'Alice/Bob', type: 'R' }] },
    { action: 'transform', inputs: ['Cake'], outputs: [{ name: 'Dessert', type: 'C' }] },
  ],
}

const link = name => `<a class="tag" href="${ARCHIVE}/tags/${encodeURIComponent(name)}/works">${name}</a>`

const PAGE = `
<div id="main">
  <ol class="work index group">
    <li class="blurb work" id="deconstruct">
      <h4 class="heading"><a href="${ARCHIVE}/works/1">A work</a></h4>
      <h5 class="fandoms heading"><span class="landmark">Fandoms:</span> ${link('Harry Potter - J. K. Rowling')}</h5>
      <ul class="tags commas">
        <li class="warnings">${link('No Archive Warnings Apply')}</li>
        <li class="relationships">${link('Harry/Draco')}</li>
        <li class="freeforms">${link('Fluff')}</li>
      </ul>
    </li>
    <li class="blurb work" id="transform">
      <h4 class="heading"><a href="${ARCHIVE}/works/2">Another work</a></h4>
      <h5 class="fandoms heading"><span class="landmark">Fandoms:</span> ${link('Original Work')}</h5>
      <ul class="tags commas">
        <li class="warnings">${link('No Archive Warnings Apply')}</li>
        <li class="characters">${link('Alice')}</li>
        <li class="characters">${link('Bob')}</li>
      </ul>
    </li>
  </ol>

  <dl class="work meta group" id="meta">
    <dt class="fandom tags">Fandom:</dt>
    <dd class="fandom tags"><ul class="commas"><li>${link('Harry Potter - J. K. Rowling')}</li></ul></dd>
    <dt class="relationship tags">Relationship:</dt>
    <dd class="relationship tags"><ul class="commas"><li>${link('Harry/Draco')}</li></ul></dd>
    <dt class="freeform tags">Additional Tags:</dt>
    <dd class="freeform tags"><ul class="commas"><li>${link('Fluff')}</li></ul></dd>
    <dt class="language">Language:</dt>
    <dd class="language">English</dd>
  </dl>

  <dl class="work meta group" id="meta-grown">
    <dt class="character tags">Character:</dt>
    <dd class="character tags"><ul class="commas"><li>${link('Alice')}</li></ul></dd>
    <dt class="freeform tags">Additional Tags:</dt>
    <dd class="freeform tags"><ul class="commas"><li>${link('Cake')}</li></ul></dd>
  </dl>
</div>
`

describe('tag sets that add tags of their own type', { skip }, () => {
  let browser
  let page

  before(async () => {
    ensureBuilt()
    const css = await readFile(join(DIST, 'content_script', 'content_script.css'), 'utf8')
    const js = await readFile(join(DIST, 'content_script', 'content_script.js'), 'utf8')
    browser = await launch(chromePath)
    page = await browser.newPage()
    await page.goto('about:blank')
    await page.evaluate(installMock, { 'option.tagSets': TAG_SETS })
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

  /**
   * The tags a list shows, in order, each with the AO3 class of the group it
   * sits in (a blurb's `li`, a work page's `dd`), its link and hover text.
   */
  const shown = list => page.evaluate(sel => [...document.querySelectorAll(`${sel} a.tag`)]
    .filter(a => a.checkVisibility())
    .map((a) => {
      const group = a.closest('dd') ?? a.closest('li')
      return {
        group: [...group.classList].find(c => !c.startsWith('AO3E') && c !== 'tags'),
        name: a.textContent,
        href: a.href,
        title: a.getAttribute('title'),
      }
    }), list)

  const added = (group, name, title) => ({ group, name, href: `${ARCHIVE}${tagUrlFromName(name)}`, title })
  const own = (group, name) => ({ group, name, href: `${ARCHIVE}/tags/${encodeURIComponent(name)}/works`, title: null })

  /** The labels of a work page's groups that show, in order. */
  const labels = (meta = 'meta') => page.evaluate(id => [...document.querySelectorAll(`#${id} > dt`)]
    .filter(dt => dt.checkVisibility())
    .map(dt => [dt.className.split(' ').find(c => !c.startsWith('AO3E') && c !== 'tags'), dt.textContent.trim()]), meta)

  const replaced = tagSetHover({ name: 'Harry Potter', originals: ['Harry/Draco'] })

  test('a blurb shows each component in its type\'s group: a new group where the work has none', async () => {
    assert.deepEqual(await shown('#deconstruct ul.tags'), [
      own('warnings', 'No Archive Warnings Apply'),
      added('characters', 'Harry Potter', replaced),
      added('characters', 'Draco Malfoy', replaced),
      own('freeforms', 'Fluff'),
      added('freeforms', 'Rivals', replaced),
    ])
  })

  test('a work page builds the missing group in AO3\'s order, under its own label, and drops a group left empty', async () => {
    assert.deepEqual(await shown('#meta'), [
      own('fandom', 'Harry Potter - J. K. Rowling'),
      added('character', 'Harry Potter', replaced),
      added('character', 'Draco Malfoy', replaced),
      own('freeform', 'Fluff'),
      added('freeform', 'Rivals', replaced),
    ])
    assert.deepEqual(await labels(), [
      ['fandom', 'Fandom:'],
      ['character', 'Characters:'],
      ['freeform', 'Additional Tags:'],
      ['language', 'Language:'],
    ])
  })

  test('a work page\'s own group that grows to two tags takes the plural label', async () => {
    assert.deepEqual((await shown('#meta-grown')).map(tag => tag.name), ['Alice', 'Dessert', 'Cake'])
    assert.deepEqual(await labels('meta-grown'), [['character', 'Characters:'], ['freeform', 'Additional Tags:']])
  })

  test('a Transform set keeps its tags and adds its own, saying what it was added for', async () => {
    assert.deepEqual(await shown('#transform ul.tags'), [
      own('warnings', 'No Archive Warnings Apply'),
      added('relationships', 'Alice/Bob', tagSetHover({ name: 'Alice/Bob', addedFor: ['Alice', 'Bob'] })),
      own('characters', 'Alice'),
      own('characters', 'Bob'),
    ])
  })

  test('a re-run adds nothing twice, and switching the sets off takes the new groups away', async () => {
    await rerun(page, () => page.evaluate(setting =>
      window.browser.storage.local.set({ 'option.tagSets': { ...setting } }), TAG_SETS))
    assert.equal((await shown('#deconstruct ul.tags')).length, 5)
    assert.equal((await shown('#meta')).length, 5)

    await rerun(page, () => page.evaluate(setting =>
      window.browser.storage.local.set({ 'option.tagSets': { ...setting, enabled: false } }), TAG_SETS))
    assert.deepEqual((await shown('#deconstruct ul.tags')).map(tag => tag.name), ['No Archive Warnings Apply', 'Harry/Draco', 'Fluff'])
    assert.deepEqual(await labels(), [
      ['fandom', 'Fandom:'],
      ['relationship', 'Relationship:'],
      ['freeform', 'Additional Tags:'],
      ['language', 'Language:'],
    ])
    assert.deepEqual(await labels('meta-grown'), [['character', 'Character:'], ['freeform', 'Additional Tags:']])
  })
})
