import assert from 'node:assert/strict'
import { after, before, describe, test } from 'node:test'

import { replacedRuleNote, SET_PROBLEMS, TAG_SET_ACTIONS } from '../../src/common/tagSets.ts'
import { mentions, skip, startOptions, stubArchive, until } from './optionsPage.mjs'

const ROW = 'tag-sets'
const LIST = 'tag-sets'
const KEY = 'option.tagSets'

const consolidate = (prime, synonyms) => ({ action: 'consolidate', inputs: synonyms, outputs: [{ name: prime }] })
const BLOOD = consolidate('Blood', ['Gore'])
const GUTS_RULE = { target: 'F', value: 'Guts', matcher: 'exact', behavior: 'hide' }
const OTHER_RULE = { target: 'tag', value: 'Angst', matcher: 'exact', behavior: 'collapse' }

const seed = (sets, filters = []) => ({
  [KEY]: { enabled: true, sets },
  'option.rules': { enabled: true, colors: {}, filters },
})

/**
 * The Tag sets row: a list of sets, each edited in a dialog that takes the
 * set's action, its input tags and its output tags. What's checked is what the
 * dialog stores, in the setting and, when a Consolidate set's new synonym
 * leaves an exact rule with no effect, in the rules.
 */
describe('options UI — tag sets', { skip }, () => {
  let session

  before(async () => {
    session = await startOptions()
  }, { timeout: 180000 })

  after(() => session?.close())

  const open = (sets, filters) => session.open({
    seed: seed(sets, filters),
    hash: `#${ROW}`,
    // Tall enough for a type select low in the dialog to open its list in full.
    viewport: { width: 800, height: 1000 },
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

  /** Open one of the dialog's selects and pick the choice whose value is `value`. */
  const choose = async (options, dialog, field, index, value) => {
    const select = (await dialog.$$(`[data-set-field="${field}"]`))[index]
    assert.ok(select, `no ${field} select ${index}`)
    await select.click()
    const choice = await options.page.waitForSelector(`[role="option"][data-value="${value}"]`)
    await options.calm()
    await choice.evaluate(el => el.scrollIntoView({ block: 'nearest' }))
    const reachable = await choice.evaluate((el) => {
      const box = el.getBoundingClientRect()
      return el.contains(document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2))
    })
    assert.ok(reachable, `the ${value} choice is drawn where a click lands`)
    await choice.click()
    await until(`the ${field} select to show ${value}`, () => select.evaluate((el, v) => el.getAttribute('data-value') === v, value))
  }

  const addSet = async (options) => {
    const frame = await options.list(LIST)
    return options.openDialog(await options.action(frame, 'add'))
  }

  const save = async (options, dialog) => options.press(await options.action(dialog, 'save'))

  test('adds a Consolidate set from the prime and its synonyms', async () => {
    const options = await open([])
    try {
      const dialog = await addSet(options)
      await fill(options, dialog, 'output', 0, 'Blood')
      await fill(options, dialog, 'input', 0, 'Gore')
      await options.press(await options.action(dialog, 'add-input'))
      await fill(options, dialog, 'input', 1, 'Blood & Violence')
      await save(options, dialog)
      await until('the set to be stored', async () => (await options.stored(KEY))?.sets?.length === 1)
      assert.deepEqual((await options.stored(KEY)).sets, [consolidate('Blood', ['Gore', 'Blood & Violence'])])
    }
    finally {
      await options.close()
    }
  })

  test('adds a set of each other action, an output with its own type among them', async () => {
    const options = await open([])
    try {
      const expected = [
        { action: 'deduplicate', inputs: ['Blood & Violence'], outputs: [{ name: 'Blood' }] },
        { action: 'deconstruct', inputs: ['Harry/Draco'], outputs: [{ name: 'Harry Potter', type: 'C' }, { name: 'Draco Malfoy' }] },
        { action: 'combine', inputs: ['Alice', 'Bob'], outputs: [{ name: 'Alice/Bob' }] },
        { action: 'transform', inputs: ['Cake'], outputs: [{ name: 'Dessert', type: 'F' }] },
      ]
      for (const set of expected) {
        const dialog = await addSet(options)
        await choose(options, dialog, 'action', 0, set.action)
        for (const [i, name] of set.inputs.entries()) {
          if (i > 0)
            await options.press(await options.action(dialog, 'add-input'))
          await fill(options, dialog, 'input', i, name)
        }
        for (const [i, output] of set.outputs.entries()) {
          if (i > 0)
            await options.press(await options.action(dialog, 'add-output'))
          await fill(options, dialog, 'output', i, output.name)
          if (output.type)
            await choose(options, dialog, 'output-type', i, output.type)
        }
        await save(options, dialog)
        const count = expected.indexOf(set) + 1
        await until('the set to be stored', async () => (await options.stored(KEY))?.sets?.length === count)
      }
      assert.deepEqual((await options.stored(KEY)).sets, expected)
    }
    finally {
      await options.close()
    }
  })

  test('edits a set in place, and deletes one', async () => {
    const options = await open([BLOOD, consolidate('Fluff', ['Fluffy'])])
    try {
      const dialog = await options.openDialog(await options.action(await options.listRow(LIST, 0), 'edit-set'))
      await options.press(await options.action(dialog, 'add-input'))
      await fill(options, dialog, 'input', 1, 'Guts')
      await save(options, dialog)
      await until('the edit to be stored', async () => (await options.stored(KEY)).sets[0].inputs.length === 2)
      assert.deepEqual((await options.stored(KEY)).sets[0], consolidate('Blood', ['Gore', 'Guts']))

      await options.press(await options.action(await options.listRow(LIST, 1), 'delete-set'))
      await until('the deletion to be stored', async () => (await options.stored(KEY)).sets.length === 1)
      assert.deepEqual((await options.stored(KEY)).sets, [consolidate('Blood', ['Gore', 'Guts'])])
    }
    finally {
      await options.close()
    }
  })

  test('refuses a synonym that is a prime elsewhere', async () => {
    const options = await open([BLOOD])
    try {
      const dialog = await addSet(options)
      await fill(options, dialog, 'output', 0, 'Violence')
      await fill(options, dialog, 'input', 0, 'Blood')
      const problem = await dialog.$('[data-set-problem]')
      assert.ok(mentions(await problem.evaluate(el => el.textContent), SET_PROBLEMS.onOtherSet('Blood', TAG_SET_ACTIONS.consolidate.outputs)))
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
        await options.press(await options.action(dialog, 'add-input'))
        await fill(options, dialog, 'input', 1, 'Guts')
        await save(options, dialog)

        const choice = await dialog.waitForSelector('[data-rule-fix="0"]')
        assert.equal(await dialog.$('[data-rule-fix="1"]'), null, 'only the rule on the new synonym is listed')
        const checked = value => choice.$eval(`[data-fix="${value}"]`, el => el.getAttribute('aria-checked'))
        assert.equal(await checked('retarget'), 'true', 'pointing it at the prime is the default')
        // A real click, which only lands on a choice the dialog draws.
        await (await choice.$(`[data-fix="${fix}"]`)).click()
        assert.equal(await checked(fix), 'true')
        await save(options, dialog)

        await until('the set to be stored', async () => (await options.stored(KEY)).sets[0].inputs.length === 2)
        await options.saved()
        assert.deepEqual((await options.stored('option.rules')).filters, expected)
      }
      finally {
        await options.close()
      }
    })
  }

  test('a Deconstruct set over an exact rule saves with no prompt, and leaves the rules alone', async () => {
    const rule = { target: 'R', value: 'Harry/Draco', matcher: 'exact', behavior: 'hide' }
    const options = await open([], [rule])
    try {
      const dialog = await addSet(options)
      await choose(options, dialog, 'action', 0, 'deconstruct')
      await fill(options, dialog, 'input', 0, 'Harry/Draco')
      await fill(options, dialog, 'output', 0, 'Harry Potter')
      // One press stores the set: a prompt about the rule would hold it back.
      await save(options, dialog)
      await until('the set to be stored', async () => (await options.stored(KEY))?.sets?.length === 1)
      assert.deepEqual((await options.stored('option.rules')).filters, [rule])
    }
    finally {
      await options.close()
    }
  })

  test('going back from the rules and taking the new synonym out leaves its rule alone', async () => {
    const options = await open([BLOOD], [GUTS_RULE, OTHER_RULE])
    try {
      const dialog = await options.openDialog(await options.action(await options.listRow(LIST, 0), 'edit-set'))
      await options.press(await options.action(dialog, 'add-input'))
      await fill(options, dialog, 'input', 1, 'Guts')
      await save(options, dialog)
      await dialog.waitForSelector('[data-rule-fix="0"]')
      await options.press(await options.action(dialog, 'back'))
      await options.press((await dialog.$$('[data-action="remove-input"]'))[1])
      await save(options, dialog)
      await until('the set to be stored', async () => (await options.stored(KEY)).sets[0].inputs.length === 1)
      await options.saved()
      assert.deepEqual((await options.stored('option.rules')).filters, [GUTS_RULE, OTHER_RULE])
    }
    finally {
      await options.close()
    }
  })
})

/**
 * An exact rule on a tag a set always replaces has no effect: the rules list
 * says so on its row, and the rule editor under the value while the value is
 * such a tag.
 */
describe('options UI — rules on a replaced tag', { skip }, () => {
  let session

  before(async () => {
    session = await startOptions()
  }, { timeout: 180000 })

  after(() => session?.close())

  const NOTE = replacedRuleNote(['Blood'])

  test('the rules list marks a rule kept on a replaced tag, and only that one', async () => {
    const options = await session.open({ seed: seed([BLOOD], [{ target: 'tag', value: 'Gore', matcher: 'exact' }, OTHER_RULE]), hash: '#rules' })
    try {
      const notes = await Promise.all([0, 1].map(async (at) => {
        const note = await (await options.listRow('rules', at)).$('[data-replaced-note]')
        return note && note.evaluate(el => el.textContent)
      }))
      assert.ok(mentions(notes[0], NOTE))
      assert.equal(notes[1], null)
    }
    finally {
      await options.close()
    }
  })

  test('the rule editor says so while the value typed is a replaced tag', async () => {
    const options = await session.open({
      seed: seed([BLOOD]),
      hash: '#rules',
      prepare: page => stubArchive(page, () => ({ json: [] })),
    })
    try {
      const dialog = await options.openDialog(await options.action(await options.list('rules'), 'add'))
      const value = await dialog.$('[data-rule-field="value"]')
      await value.type('Gore')
      const note = await dialog.waitForSelector('[data-replaced-note]')
      assert.ok(mentions(await note.evaluate(el => el.textContent), NOTE))
      await value.type('s')
      await until('the note to go once the value is no replaced tag', async () => await dialog.$('[data-replaced-note]') === null)
    }
    finally {
      await options.close()
    }
  })
})
