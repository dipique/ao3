import assert from 'node:assert/strict'
import { after, before, describe, test } from 'node:test'

import { installMock } from '../e2e/helpers.mjs'
import { loadModuleInPage, skipWithoutChrome } from '../siteExport/helpers.mjs'

/**
 * The migration an install or update runs, over a `storage.local` mock: a
 * stored tag consolidation becomes tag sets. What the planner decides is tested
 * in `tagSetMigration.test.mjs`; this is what ends up in storage.
 */

const LEGACY = {
  'option.tagConsolidation': {
    enabled: true,
    sets: [{ prime: 'Blood', synonyms: ['Gore', 'Blood & Violence'] }],
  },
}

describe('the tag set migration in the background', { skip: skipWithoutChrome }, () => {
  let page
  let close

  before(async () => {
    ({ page, close } = await loadModuleInPage('test/trackedLists/backgroundEntry.ts', 'Background', {
      prepare: blank => blank.evaluate(installMock, {}),
    }))
  }, { timeout: 120000 })

  after(async () => close?.())

  /** The stored options after running the migration over `seed`, `runs` times. */
  async function migrated(seed, runs) {
    return page.evaluate(async (seed, runs) => {
      await window.browser.storage.local.clear()
      await window.browser.storage.local.set(seed)
      for (let i = 0; i < runs; i++)
        await window.Background.migrate()
      const stored = await window.browser.storage.local.get(null)
      return Object.fromEntries(Object.entries(stored).filter(([key]) => key.startsWith('option.tag')))
    }, seed, runs)
  }

  test('a stored tag consolidation becomes Consolidate sets, and running again changes nothing', async () => {
    const expected = {
      'option.tagSets': {
        enabled: true,
        sets: [{ action: 'consolidate', inputs: ['Gore', 'Blood & Violence'], outputs: [{ name: 'Blood' }] }],
      },
    }
    assert.deepEqual(await migrated(LEGACY, 1), expected)
    assert.deepEqual(await migrated(LEGACY, 2), expected)
  })
})
