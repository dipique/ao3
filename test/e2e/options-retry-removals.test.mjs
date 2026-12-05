import assert from 'node:assert/strict'
import { after, before, describe, test } from 'node:test'

import { createDefaultMarks, setMark } from '../../src/common/workMarks.ts'
import { storedListIds, storedLists, until } from './helpers.mjs'
import { skip, startOptions, stubArchive } from './optionsPage.mjs'

const KEY = 'marked-for-later:tester'
/** The history entry of work 13, which AO3 deleted. */
const READING = '41742037436'

const blurb = id => `<li class="work blurb group" id="work_${id}" role="article">
  <div class="header module"><h4 class="heading"><a href="/works/${id}">Work ${id}</a></h4></div>
</li>`

/** Works 11 to 13 on the stored copy: 11 and 13 marked read, 13 deleted by AO3. */
function seed() {
  let marks = createDefaultMarks()
  marks = setMark(marks, '11', 'read', true)
  marks = setMark(marks, '13', 'read', true)
  return {
    'option.user': { userId: 'tester' },
    'option.workMarks': { enabled: true, marks },
    ...storedLists({ [KEY]: { scrapedAt: Date.now() - 60_000, blurbsHtml: [11, 12, 13].map(blurb), descriptor: { sourceId: 'marked-for-later', label: 'Marked for Later — tester' } } }),
    'cache.deletedWorks': { [(13).toString(36)]: { at: Date.now(), reading: READING } },
  }
}

/**
 * The Marked for Later tile's More menu offers to take the works marked read
 * off the list again, for a list that has fallen out of step with the marks:
 * each is asked off AO3, and each AO3 takes off leaves the stored copy.
 */
describe('options UI — Retry Failed Removals', { skip }, () => {
  let session

  before(async () => {
    session = await startOptions()
  }, { timeout: 180000 })

  after(() => session?.close())

  test('More takes the works marked read off AO3 and off the stored copy', async () => {
    let archive
    const options = await session.open({
      seed: seed(),
      hash: '#user-profile-lists',
      viewport: { width: 1280, height: 900 },
      prepare: async (page) => {
        archive = await stubArchive(page, (url) => {
          const path = new URL(url).pathname
          if (path === '/token_dispenser.json')
            return { json: { token: 'a-token' } }
          if (path === '/works/11/mark_as_read' || path === `/users/tester/readings/${READING}`)
            return { body: '' }
          return { status: 404, body: '' }
        })
      },
    })
    try {
      await until('the tile to read its copy', async () => await options.tileFigure('marked-for-later', 'count') === '3')
      await options.openMenu(await options.action(await options.tile('marked-for-later'), 'more'))
      await options.press(await options.menuItem('retry-removals'))

      await until('the works to come off the copy', async () => storedListIds((await options.stored('cache.searchLists'))[KEY]).join() === '12')
      await archive.heard()
      const asked = archive.asked.map(url => new URL(url).pathname).filter(path => path !== '/token_dispenser.json')
      assert.deepEqual(asked, ['/works/11/mark_as_read', `/users/tester/readings/${READING}`])
      await until('the tile to say what came of it', async () => !!await (await options.tile('marked-for-later')).$('[data-removal-summary]'))
    }
    finally {
      await options.close()
    }
  })
})
