import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import { planTagSetMigration, withLegacyTagSetsConverted } from '../../src/common/tagSets.ts'

/** What `migrate()` does with a plan: write what it returns, and drop the old key whenever there is one. */
function run(stored) {
  const plan = planTagSetMigration(stored)
  if (plan === null)
    return stored
  const { tagConsolidation: _old, ...rest } = stored
  return { ...rest, ...plan }
}

const LEGACY = {
  enabled: true,
  sets: [
    { prime: 'Blood', synonyms: ['Gore', 'Blood & Violence'] },
    { prime: 'Violence', synonyms: ['Blood & Violence'] },
  ],
}

describe('planTagSetMigration', () => {
  test('turns each saved set into a Consolidate set, and a second run does nothing', () => {
    const once = run({ tagConsolidation: LEGACY, rules: 'kept' })
    assert.deepEqual(once, {
      rules: 'kept',
      tagSets: {
        enabled: true,
        sets: [
          { action: 'consolidate', inputs: ['Gore', 'Blood & Violence'], outputs: [{ name: 'Blood' }] },
          { action: 'consolidate', inputs: ['Blood & Violence'], outputs: [{ name: 'Violence' }] },
        ],
      },
    })
    assert.equal(planTagSetMigration(once), null)
    assert.deepEqual(run(once), once)
  })

  test('keeps a switched-off setting switched off, with no sets', () => {
    assert.deepEqual(run({ tagConsolidation: { enabled: false, sets: [] } }), { tagSets: { enabled: false, sets: [] } })
  })

  test('keeps tag sets already stored, and only drops the old key', () => {
    const current = { enabled: true, sets: [{ action: 'deduplicate', inputs: ['Sad'], outputs: [{ name: 'Angst' }] }] }
    assert.deepEqual(planTagSetMigration({ tagConsolidation: LEGACY, tagSets: current }), {})
    assert.deepEqual(run({ tagConsolidation: LEGACY, tagSets: current }), { tagSets: current })
  })

  test('does nothing when neither key is stored', () => {
    assert.equal(planTagSetMigration({}), null)
  })

  test('reads a damaged old value as far as it goes', () => {
    assert.deepEqual(run({ tagConsolidation: null }), { tagSets: { enabled: false, sets: [] } })
    assert.deepEqual(run({ tagConsolidation: { enabled: true, sets: [null, { prime: 'Blood' }, { prime: 3, synonyms: ['Gore', 4] }] } }), {
      tagSets: {
        enabled: true,
        sets: [
          { action: 'consolidate', inputs: [], outputs: [{ name: 'Blood' }] },
          { action: 'consolidate', inputs: ['Gore'], outputs: [{ name: '' }] },
        ],
      },
    })
  })
})

describe('withLegacyTagSetsConverted', () => {
  const CONVERTED = run({ tagConsolidation: LEGACY }).tagSets
  const current = { enabled: true, sets: [{ action: 'transform', inputs: ['A'], outputs: [{ name: 'B' }] }] }

  test('options from an older build carry the sets their tag consolidation stands for, so they replace the current ones', () => {
    assert.deepEqual(withLegacyTagSetsConverted({ tagConsolidation: LEGACY, rules: 'kept' }), { rules: 'kept', tagSets: CONVERTED })
  })

  test('reads storage keys through the key it is given', () => {
    const prefixed = name => `option.${name}`
    assert.deepEqual(withLegacyTagSetsConverted({ 'option.tagConsolidation': LEGACY }, prefixed), { 'option.tagSets': CONVERTED })
  })

  test('tag sets beside a tag consolidation win, and options without one come back as they are', () => {
    assert.deepEqual(withLegacyTagSetsConverted({ tagConsolidation: LEGACY, tagSets: current }), { tagSets: current })
    const plain = { rules: 'kept' }
    assert.equal(withLegacyTagSetsConverted(plain), plain)
  })
})
