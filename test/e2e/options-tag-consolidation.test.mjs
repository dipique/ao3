import assert from 'node:assert/strict'
import { after, before, describe, test } from 'node:test'

import { SET_PROBLEMS, synonymRuleNote } from '../../src/common/tagConsolidation.ts'
import { mentions, skip, startOptions, stubArchive, until } from './optionsPage.mjs'

const ROW = 'tag-consolidation'
const LIST = 'tag-consolidation'
const KEY = 'option.tagConsolidation'

const BLOOD = { prime: 'Blood', synonyms: ['Gore'] }
const GUTS_RULE = { target: 'F', value: 'Guts', matcher: 'exact', behavior: 'hide' }
const OTHER_RULE = { target: 'tag', value: 'Angst', matcher: 'exact', behavior: 'collapse' }

const seed = (sets, filters = []) => ({
  [KEY]: { enabled: true, sets },
  'option.rules': { enabled: true, colors: {}, filters },
})

/**
 * The Tag consolidation row: a list of sets, each edited in a dialog that takes
 * the prime and its synonyms. What's checked is what the dialog stores, in the
 * setting and, when a new synonym leaves an exact rule with no effect, in the
 * rules.
 */
describe('options UI — tag consolidation', { skip }, () => {
  let session

  before(async () => {
    session = await startOptions()
  }, { timeout: 180000 })

  after(() => session?.close())

  const open = (sets, filters) => session.open({
    seed: seed(sets, filters),
    hash: `#${ROW}`,
    // Nothing reaches the real archive: the name fields ask for suggestions.
    prepare: page => stubArchive(page, () => ({ json: [] })),
  })

  /** Fill one of the dialog's name fields, replacing what it held. */
  const fill = async (options, dialog, field, index, text) => {
    const input = (await dialog.$$(`[data-set-field="${field}"]`))[index]
    assert.ok(input, `no ${field} field ${index}`)
    await input.click({ clickCount: 3 })
    await options.page.keyboard.press('Backspace')
    await input.type(text)
  }

  const addSet = async (options) => {
    const frame = await options.list(LIST)
    return options.openDialog(await options.action(frame, 'add'))
  }

  test('adds a set from the prime and its synonyms', async () => {
    const options = await open([])
    try {
      const dialog = await addSet(options)
      await fill(options, dialog, 'prime', 0, 'Blood')
      await fill(options, dialog, 'synonym', 0, 'Gore')
      await options.press(await options.action(dialog, 'add-synonym'))
      await fill(options, dialog, 'synonym', 1, 'Blood & Violence')
      await options.press(await options.action(dialog, 'save'))
      await until('the set to be stored', async () => (await options.stored(KEY))?.sets?.length === 1)
      assert.deepEqual((await options.stored(KEY)).sets, [{ prime: 'Blood', synonyms: ['Gore', 'Blood & Violence'] }])
    }
    finally {
      await options.close()
    }
  })

  test('edits a set in place, and deletes one', async () => {
    const options = await open([BLOOD, { prime: 'Fluff', synonyms: ['Fluffy'] }])
    try {
      const dialog = await options.openDialog(await options.action(await options.listRow(LIST, 0), 'edit-set'))
      await options.press(await options.action(dialog, 'add-synonym'))
      await fill(options, dialog, 'synonym', 1, 'Guts')
      await options.press(await options.action(dialog, 'save'))
      await until('the edit to be stored', async () => (await options.stored(KEY)).sets[0].synonyms.length === 2)
      assert.deepEqual((await options.stored(KEY)).sets[0], { prime: 'Blood', synonyms: ['Gore', 'Guts'] })

      await options.press(await options.action(await options.listRow(LIST, 1), 'delete-set'))
      await until('the deletion to be stored', async () => (await options.stored(KEY)).sets.length === 1)
      assert.deepEqual((await options.stored(KEY)).sets, [{ prime: 'Blood', synonyms: ['Gore', 'Guts'] }])
    }
    finally {
      await options.close()
    }
  })

  test('refuses a synonym that is a prime elsewhere', async () => {
    const options = await open([BLOOD])
    try {
      const dialog = await addSet(options)
      await fill(options, dialog, 'prime', 0, 'Violence')
      await fill(options, dialog, 'synonym', 0, 'Blood')
      const problem = await dialog.$('[data-set-problem]')
      assert.ok(mentions(await problem.evaluate(el => el.textContent), SET_PROBLEMS.synonymIsPrime('Blood')))
      assert.equal(await (await options.action(dialog, 'save')).evaluate(el => el.disabled), true)
    }
    finally {
      await options.close()
    }
  })

  for (const [fix, expected] of [
    ['retarget', [{ ...GUTS_RULE, value: 'Blood' }, OTHER_RULE]],
    ['delete', [OTHER_RULE]],
    ['keep', [GUTS_RULE, OTHER_RULE]],
  ]) {
    test(`a new synonym's exact rule: ${fix}`, async () => {
      const options = await open([BLOOD], [GUTS_RULE, OTHER_RULE])
      try {
        const dialog = await options.openDialog(await options.action(await options.listRow(LIST, 0), 'edit-set'))
        await options.press(await options.action(dialog, 'add-synonym'))
        await fill(options, dialog, 'synonym', 1, 'Guts')
        await options.press(await options.action(dialog, 'save'))

        const choice = await dialog.waitForSelector('[data-rule-fix="0"]')
        assert.equal(await dialog.$('[data-rule-fix="1"]'), null, 'only the rule on the new synonym is listed')
        const checked = value => choice.$eval(`[data-fix="${value}"]`, el => el.getAttribute('aria-checked'))
        assert.equal(await checked('retarget'), 'true', 'pointing it at the prime is the default')
        // A real click, which only lands on a choice the dialog draws.
        await (await choice.$(`[data-fix="${fix}"]`)).click()
        assert.equal(await checked(fix), 'true')
        await options.press(await options.action(dialog, 'save'))

        await until('the set to be stored', async () => (await options.stored(KEY)).sets[0].synonyms.length === 2)
        await options.saved()
        assert.deepEqual((await options.stored('option.rules')).filters, expected)
      }
      finally {
        await options.close()
      }
    })
  }
})

/**
 * An exact rule on a synonym has no effect: the rules list says so on its row,
 * and the rule editor under the value while the value is a synonym.
 */
describe('options UI — rules on a synonym', { skip }, () => {
  let session

  before(async () => {
    session = await startOptions()
  }, { timeout: 180000 })

  after(() => session?.close())

  const NOTE = synonymRuleNote(['Blood'])

  test('the rules list marks a rule kept on a synonym, and only that one', async () => {
    const options = await session.open({ seed: seed([BLOOD], [{ target: 'tag', value: 'Gore', matcher: 'exact' }, OTHER_RULE]), hash: '#rules' })
    try {
      const notes = await Promise.all([0, 1].map(async (at) => {
        const note = await (await options.listRow('rules', at)).$('[data-synonym-note]')
        return note && note.evaluate(el => el.textContent)
      }))
      assert.ok(mentions(notes[0], NOTE))
      assert.equal(notes[1], null)
    }
    finally {
      await options.close()
    }
  })

  test('the rule editor says so while the value typed is a synonym', async () => {
    const options = await session.open({
      seed: seed([BLOOD]),
      hash: '#rules',
      prepare: page => stubArchive(page, () => ({ json: [] })),
    })
    try {
      const dialog = await options.openDialog(await options.action(await options.list('rules'), 'add'))
      const value = await dialog.$('[data-rule-field="value"]')
      await value.type('Gore')
      const note = await dialog.waitForSelector('[data-synonym-note]')
      assert.ok(mentions(await note.evaluate(el => el.textContent), NOTE))
      await value.type('s')
      await until('the note to go once the value is no synonym', async () => await dialog.$('[data-synonym-note]') === null)
    }
    finally {
      await options.close()
    }
  })
})
