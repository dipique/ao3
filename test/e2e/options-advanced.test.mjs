import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, describe, test } from 'node:test'

import { bundleForPage } from '../siteExport/helpers.mjs'
import { allStoredLists, holdsLists, seedLists, seedMisses, storedMisses } from './helpers.mjs'
import { captureDownloads, skip, startOptions, until } from './optionsPage.mjs'
import { toastTypes } from './toasts.mjs'

const WIDE = { width: 1280, height: 800 }
const IMPORT_EXPORT = 'import-export'
const FANDOM_IDS = 'learned-fandom-ids'

const learned = names => Object.fromEntries(names.map((name, i) => [name.toLowerCase(), { id: i + 1, name }]))

/** A key of every kind the export variants sort between. */
const SEED = {
  'option.verbose': false,
  'option.compressSearchUrls': false,
  ...seedLists({ 'tag-works:x': { v: 3, scrapedAt: 1, ids: '' } }),
  ...seedMisses({ 'tag-works:x': '1' }),
  'chapterDates.12': ['2024-01-01'],
  'blurbIndex': {},
  'workTextIndex': {},
  'workText.12': 'The text of work 12',
  'fandomCache.fandoms': learned(['Good Omens (TV)', 'Discworld - Terry Pratchett']),
  'fandomCache.characters': learned(['Crowley (Good Omens)']),
}

/** Each variant in the Export menu, by what its item does, with the file it saves and what that file holds. */
const VARIANTS = [
  {
    item: 'all',
    file: /^AO3-Enhancements_\d{4}-\d{2}-\d{2}_[\d-]{8}\.json$/,
    keeps: key => !key.startsWith('workText'),
  },
  {
    item: 'options',
    file: /^AO3-Enhancements_options_\d{4}-\d{2}-\d{2}_[\d-]{8}\.json$/,
    keeps: key => key.startsWith('option.'),
  },
  {
    item: 'cache',
    file: /^AO3-Enhancements_cache_\d{4}-\d{2}-\d{2}_[\d-]{8}\.json$/,
    keeps: key => key.startsWith('cache.') || key.startsWith('blurb') || key.startsWith('chapterDates.') || holdsLists(key),
  },
]

/**
 * Advanced in the settings row: *Your data*'s buttons are the row's 28 px
 * controls, Export opens its three variants (and says what none of them
 * carries), each saving the keys it names, and *Learned fandom ids* exports and
 * clears what was learned. *Under the hood* is three switch rows.
 */
describe('options UI — Advanced', { skip }, () => {
  let session

  before(async () => {
    session = await startOptions()
  }, { timeout: 180000 })

  after(() => session?.close())

  const open = () => session.open({
    seed: SEED,
    hash: '#your-data',
    viewport: WIDE,
    prepare: page => page.evaluateOnNewDocument(captureDownloads),
  })

  test('Your data\'s buttons are the row\'s 28 px controls', async () => {
    const options = await open()
    try {
      const buttons = [
        await options.action(await options.row(IMPORT_EXPORT), 'import'),
        await options.action(await options.row(IMPORT_EXPORT), 'export'),
        await options.action(await options.row(FANDOM_IDS), 'export'),
        await options.action(await options.row(FANDOM_IDS), 'clear'),
      ]
      for (const button of buttons) {
        const drawn = await button.evaluate((el) => {
          const style = getComputedStyle(el)
          return { height: el.getBoundingClientRect().height, fontSize: style.fontSize, radius: style.borderTopLeftRadius, disabled: el.disabled }
        })
        assert.deepEqual(drawn, { height: 28, fontSize: '12.5px', radius: '7px', disabled: false }, await options.name(button))
      }
    }
    finally {
      await options.close()
    }
  })

  test('Export offers its three variants, says what none of them carries, and each saves the keys it names', async () => {
    const options = await open()
    try {
      const all = Object.keys(SEED)
      for (const { item, file, keeps } of VARIANTS) {
        await options.press(await options.action(await options.row(IMPORT_EXPORT), 'export'))
        await options.page.waitForSelector('[role="menu"]')
        const menu = await options.page.$('[role="menu"]')
        assert.deepEqual(await options.menuActions(), VARIANTS.map(variant => variant.item))
        for (const handle of await options.controls(menu, 'menuitem')) {
          assert.ok(await options.name(handle), 'each variant is named')
          assert.ok(await options.description(handle), 'and says who it is for')
        }
        assert.ok(await options.description(menu), 'the menu says what none of them carries')

        const before = await options.page.evaluate(() => window.__downloads.length)
        await (await options.menuItem(item)).click()
        await until(`${item} to hand over its file`, () => options.page.evaluate(n => window.__downloads.length > n, before))
        const saved = await options.lastDownload()
        assert.ok(saved, `${item}: nothing was saved`)
        assert.match(saved.name, file)
        assert.deepEqual(Object.keys(JSON.parse(saved.text)).filter(key => all.includes(key)).sort(), all.filter(keeps).sort(), item)
      }
      assert.deepEqual(options.problems(), [])
    }
    finally {
      await options.close()
    }
  })

  /**
   * Import a settings file holding `items` into the options page over `seed`,
   * through the row's Import button, and hand the page to `check` once the
   * migrations it then asks the background for have run: the real ones, over
   * the storage the page imported into.
   */
  async function importing(items, seed, check) {
    const dir = await mkdtemp(join(tmpdir(), 'ao3e-import-'))
    const file = join(dir, 'settings.json')
    await writeFile(file, JSON.stringify(items))
    const options = await session.open({ seed: { ...SEED, ...seed }, hash: '#your-data', viewport: WIDE })
    try {
      await options.page.evaluate(await bundleForPage('test/trackedLists/backgroundEntry.ts', 'Background'))
      await options.page.evaluate(() => {
        window.browser.runtime.sendMessage = async (message) => {
          if (!('runMigrations' in message))
            return
          await window.Background.migrate()
          window.__migrated = true
        }
      })

      const button = await options.action(await options.row(IMPORT_EXPORT), 'import')
      // A click of the pointer's: the browser opens a file chooser for nothing less.
      const [chooser] = await Promise.all([options.page.waitForFileChooser(), button.click()])
      await chooser.accept([file])
      await until('the migrations to have run over the file', () => options.page.evaluate(() => window.__migrated === true))
      await check(options)
    }
    finally {
      await options.close()
      await rm(dir, { recursive: true, force: true })
    }
  }

  const listRead = scrapedAt => ({ v: 3, scrapedAt, ids: '' })

  test('Import of a file an older version saved stores each work\'s chapter dates under a key of the work\'s own, over the ones stored there', async () => {
    const file = { 'cache.chapterDates': { 12: ['2020-01-01', '2020-02-01'], 34: ['2021-03-04'] } }
    await importing(file, { 'chapterDates.56': ['2022-05-06'] }, async (options) => {
      assert.deepEqual(await options.stored('chapterDates.12'), ['2020-01-01', '2020-02-01'])
      assert.deepEqual(await options.stored('chapterDates.34'), ['2021-03-04'])
      assert.deepEqual(await options.stored('chapterDates.56'), ['2022-05-06'], 'a work the file does not hold keeps its own')
      assert.equal(await options.stored('cache.chapterDates'), null, 'the dates are not stored as the file held them')
    })
  })

  test('Import of a file an older version saved stores each of its lists under a key of its own, over the one stored there, with what the file says it failed to find', async () => {
    const imported = listRead(5)
    const other = listRead(6)
    const untouched = listRead(7)
    const file = {
      'option.verbose': true,
      'cache.searchLists': { 'tag-works:x': imported, 'tag-works:y': other },
      'cache.searchMisses': { 'tag-works:y': '2' },
    }
    const seed = { ...seedLists({ 'tag-works:x': listRead(1), 'tag-works:z': untouched }), ...seedMisses({ 'tag-works:x': '1', 'tag-works:y': '8', 'tag-works:z': '3' }) }
    await importing(file, seed, async (options) => {
      assert.equal(await options.stored('option.verbose'), true)
      assert.deepEqual(await allStoredLists(options.page), { 'tag-works:x': imported, 'tag-works:y': other, 'tag-works:z': untouched }, 'a list the file does not hold stays')
      assert.deepEqual(await storedMisses(options.page), { 'tag-works:y': '2', 'tag-works:z': '3' }, 'a list the file holds has what the file says it failed to find, and nothing else')
      assert.equal(await options.stored('cache.searchLists'), null, 'the lists are not stored as the file held them')
      assert.equal(await options.stored('cache.searchMisses'), null)
    })
  })

  test('Import of such a file replaces a stored list read later than the file\'s copy of it, as it replaces any other key', async () => {
    const imported = listRead(5)
    const file = { 'cache.searchLists': { 'tag-works:x': imported }, 'cache.searchMisses': { 'tag-works:x': '2' } }
    const seed = { ...seedLists({ 'tag-works:x': listRead(9) }), ...seedMisses({ 'tag-works:x': '1' }) }
    await importing(file, seed, async (options) => {
      assert.deepEqual(await allStoredLists(options.page), { 'tag-works:x': imported })
      assert.deepEqual(await storedMisses(options.page), { 'tag-works:x': '2' })
    })
  })

  test('Import over lists still stored as an older version kept them moves those first, so none takes the place of the file\'s afterwards', async () => {
    const imported = listRead(5)
    const kept = listRead(8)
    const file = { ...seedLists({ 'tag-works:x': imported }) }
    const seed = {
      'cache.searchLists': { 'tag-works:x': listRead(9), 'tag-works:w': kept },
      'cache.searchMisses': { 'tag-works:x': '1', 'tag-works:w': '4' },
    }
    await importing(file, seed, async (options) => {
      assert.deepEqual(await allStoredLists(options.page), { 'tag-works:x': imported, 'tag-works:w': kept })
      assert.deepEqual(await storedMisses(options.page), { 'tag-works:w': '4' }, 'and the file\'s list has only what the file says it failed to find')
      assert.equal(await options.stored('cache.searchLists'), null)
    })
  })

  test('Learned fandom ids exports what was learned, and Clear forgets it', async () => {
    const options = await open()
    try {
      const row = await options.row(FANDOM_IDS)
      await until('the learned ids to be counted', () => options.action(row, 'export').then(button => button.evaluate(el => !el.disabled)))
      await options.press(await options.action(row, 'export'))
      await until('the ids to be handed over', () => options.page.evaluate(() => window.__downloads.length > 0))
      const saved = await options.lastDownload()
      assert.match(saved.name, /^AO3-Enhancements_fandom-ids_\d{4}-\d{2}-\d{2}_[\d-]{8}\.json$/)
      assert.deepEqual(JSON.parse(saved.text), {
        fandoms: [{ name: 'Discworld - Terry Pratchett', id: 2 }, { name: 'Good Omens (TV)', id: 1 }],
        characters: [{ name: 'Crowley (Good Omens)', id: 1 }],
        relationships: [],
      })

      await options.press(await options.action(row, 'clear'))
      await until('the clear to be said', async () => (await toastTypes(options.page)).includes('success'))
      assert.deepEqual(await options.stored('fandomCache.fandoms'), {})
      assert.deepEqual(await options.stored('fandomCache.characters'), {})
      assert.equal(await (await options.action(row, 'export')).evaluate(el => el.disabled), true)
      assert.equal(await (await options.action(row, 'clear')).evaluate(el => el.disabled), true)
    }
    finally {
      await options.close()
    }
  })

  test('Under the hood is three switch rows, each storing its option', async () => {
    const options = await session.open({ hash: '#under-the-hood', viewport: WIDE })
    try {
      const rows = await options.page.$$eval('[data-category="advanced"] #under-the-hood .option-row', els => els.map(el => el.id))
      assert.deepEqual(rows, ['compress-search-urls', 'verbose', 'impersonate-user-requests'])
      for (const [id, key] of [['compress-search-urls', 'option.compressSearchUrls'], ['verbose', 'option.verbose'], ['impersonate-user-requests', 'option.impersonateUserRequests']]) {
        await options.press(await options.control(await options.row(id), 'switch'))
        await until(`${key} to be written`, async () => await options.lastWrite(key) !== null)
        assert.equal(await options.stored(key), true, id)
      }
    }
    finally {
      await options.close()
    }
  })
})
