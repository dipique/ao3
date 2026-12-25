import assert from 'node:assert/strict'
import { after, before, describe, test } from 'node:test'

import { replacedRuleNote } from '../../src/common/tagSets.ts'
import { SET_ORDER_OFF } from '../../src/options_ui/model/tagSets.ts'
import { mentions, skip, startOptions, stubArchive, until } from './optionsPage.mjs'

const ROW = 'tag-sets'
const LIST = 'tag-sets'
const KEY = 'option.tagSets'

const consolidate = (prime, synonyms) => ({ action: 'consolidate', inputs: synonyms, outputs: [{ name: prime }] })
const BLOOD = consolidate('Blood', ['Gore'])
const FLUFF = consolidate('Fluff', ['Fluffy'])
const ANGST = consolidate('Angst', ['Sad'])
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

  const open = (sets, filters, width = 800) => session.open({
    seed: seed(sets, filters),
    hash: `#${ROW}`,
    // Tall enough for a type select low in the dialog to open its list in full.
    viewport: { width, height: 1000 },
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
        { action: 'specify', inputs: ['Tree', 'Plant'], outputs: [{ name: 'Oak Tree' }, { name: 'Maple Tree' }] },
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
    const options = await open([BLOOD, FLUFF])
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

  test('saves a synonym that is a prime elsewhere', async () => {
    const options = await open([BLOOD])
    try {
      const dialog = await addSet(options)
      await fill(options, dialog, 'output', 0, 'Violence')
      await fill(options, dialog, 'input', 0, 'Blood')
      assert.equal(await dialog.$('[data-set-problem]'), null)
      await save(options, dialog)
      await until('the set to be stored', async () => (await options.stored(KEY)).sets.length === 2)
      assert.deepEqual((await options.stored(KEY)).sets, [BLOOD, consolidate('Violence', ['Blood'])])
    }
    finally {
      await options.close()
    }
  })

  /** Whether a row's order button is off, and what it says about why. */
  const orderButton = async (options, row, action) => {
    const button = await options.action(await options.listRow(LIST, row), action)
    return { disabled: await button.evaluate(el => el.disabled), why: await options.description(button) }
  }

  test('moving a set stores the new order, and the first and last go no further', async () => {
    const options = await open([BLOOD, FLUFF, ANGST])
    try {
      assert.equal((await orderButton(options, 0, 'move-up')).disabled, true)
      assert.equal((await orderButton(options, 2, 'move-down')).disabled, true)
      assert.equal((await orderButton(options, 1, 'move-up')).disabled, false)

      await options.press(await options.action(await options.listRow(LIST, 2), 'move-up'))
      await until('the order to be stored', async () => (await options.stored(KEY)).sets[1].outputs[0].name === 'Angst')
      assert.deepEqual((await options.stored(KEY)).sets, [BLOOD, ANGST, FLUFF])
    }
    finally {
      await options.close()
    }
  })

  /** The middle of an element, in the page's coordinates. */
  const middle = async (handle) => {
    const box = await handle.boundingBox()
    return { x: box.x + box.width / 2, y: box.y + box.height / 2 }
  }

  /**
   * Press the grip of the set row `from`, by its `data-list-row`, and move to
   * just past the middle of row `to` in the direction of travel. `release`
   * decides what happens before the button comes up.
   */
  const drag = async (options, from, to, release = async () => {}) => {
    const grip = await middle(await (await options.listRow(LIST, from)).$('[data-drag-handle]'))
    const target = await middle(await options.listRow(LIST, to))
    const ids = await options.listRowIds(LIST)
    const down = ids.indexOf(String(to)) > ids.indexOf(String(from))
    await options.page.mouse.move(grip.x, grip.y)
    await options.page.mouse.down()
    await options.page.mouse.move(grip.x, target.y + (down ? 2 : -2), { steps: 8 })
    await release()
    await options.page.mouse.up()
  }

  /** The rows marked as where a drag would drop, each as `row:side`. */
  const dropEdges = options => options.page.$$eval(
    `[data-list="${LIST}"] [data-list-row][data-drop-edge]`,
    rows => rows.map(row => `${row.dataset.listRow}:${row.dataset.dropEdge}`),
  )

  /** A point in row `row`, `fraction` of the way down it. */
  const within = async (options, row, fraction) => {
    const box = await (await options.listRow(LIST, row)).boundingBox()
    return box.y + box.height * fraction
  }

  // Below 768 px the buttons beside the grip answer a touch well past their
  // edges, and the first row's Move up is off: the grip still takes the press.
  for (const width of [800, 390]) {
    test(`dragging a set by its grip stores the order it was dropped in, ${width} px wide`, async () => {
      const options = await open([BLOOD, FLUFF, ANGST], [], width)
      try {
        await drag(options, 0, 2)
        await until('the order to be stored', async () => (await options.stored(KEY)).sets[2].outputs[0].name === 'Blood')
        assert.deepEqual((await options.stored(KEY)).sets, [FLUFF, ANGST, BLOOD])

        await drag(options, 2, 0)
        await until('the order to be stored', async () => (await options.stored(KEY)).sets[0].outputs[0].name === 'Blood')
        assert.deepEqual((await options.stored(KEY)).sets, [BLOOD, FLUFF, ANGST])
      }
      finally {
        await options.close()
      }
    })
  }

  test('Escape during a drag puts the sets back and stores nothing', async () => {
    const options = await open([BLOOD, FLUFF, ANGST])
    try {
      await drag(options, 0, 2, async () => {
        await until('the drop to be marked', async () => (await dropEdges(options)).join() === '2:after')
        await options.page.keyboard.press('Escape')
      })
      await until('the mark to go', async () => (await dropEdges(options)).length === 0)
      assert.equal((await options.listRowIds(LIST)).join(), '0,1,2')

      // The next write is this move alone, so the drag wrote nothing.
      await options.press(await options.action(await options.listRow(LIST, 1), 'move-down'))
      await until('the order to be stored', async () => (await options.stored(KEY)).sets[1].outputs[0].name === 'Angst')
      assert.deepEqual((await options.stored(KEY)).sets, [BLOOD, ANGST, FLUFF])
    }
    finally {
      await options.close()
    }
  })

  test('a search shows the matching sets, edits the one pressed, and holds the order until it is cleared', async () => {
    const options = await open([BLOOD, FLUFF, ANGST])
    try {
      const frame = await options.list(LIST)
      await (await frame.$('[data-list-filter]')).type('fluffy')
      await until('the search to apply', async () => (await options.listRowIds(LIST)).join() === '1')
      assert.deepEqual(await orderButton(options, 1, 'move-up'), { disabled: true, why: SET_ORDER_OFF })

      const dialog = await options.openDialog(await options.action(await options.listRow(LIST, 1), 'edit-set'))
      await options.press(await options.action(dialog, 'add-input'))
      await fill(options, dialog, 'input', 1, 'Soft')
      await save(options, dialog)
      await until('the edit to be stored', async () => (await options.stored(KEY)).sets[1].inputs.length === 2)
      assert.deepEqual((await options.stored(KEY)).sets, [BLOOD, consolidate('Fluff', ['Fluffy', 'Soft']), ANGST])

      await options.press(await options.action(await options.list(LIST), 'clear'))
      await until('every set to show', async () => (await options.listRowIds(LIST)).length === 3)
      assert.deepEqual(await orderButton(options, 1, 'move-up'), { disabled: false, why: '' })
    }
    finally {
      await options.close()
    }
  })

  test('under a search, a drag marks the set it lands beside and stores the move past the sets hidden around it', async () => {
    const A = consolidate('Alpha', ['Kept A'])
    const B = consolidate('Beta', ['Hidden B'])
    const C = consolidate('Gamma', ['Kept C'])
    const D = consolidate('Delta', ['Hidden D'])
    const E = consolidate('Epsilon', ['Kept E'])
    const options = await open([A, B, C, D, E])
    try {
      await (await (await options.list(LIST)).$('[data-list-filter]')).type('kept')
      await until('the search to apply', async () => (await options.listRowIds(LIST)).join() === '0,2,4')

      const grip = await middle(await (await options.listRow(LIST, 4)).$('[data-drag-handle]'))
      await options.page.mouse.move(grip.x, grip.y)
      await options.page.mouse.down()
      await options.page.mouse.move(grip.x, await within(options, 2, 0.25), { steps: 8 })
      await until('the top of Gamma to be marked', async () => (await dropEdges(options)).join() === '2:before')
      await options.page.mouse.move(grip.x, await within(options, 0, 0.75), { steps: 8 })
      await until('the bottom of Alpha to be marked', async () => (await dropEdges(options)).join() === '0:after')
      await options.page.mouse.up()

      await until('the order to be stored', async () => (await options.stored(KEY)).sets[1].outputs[0].name === 'Epsilon')
      assert.deepEqual((await options.stored(KEY)).sets, [A, E, B, C, D])
      assert.deepEqual(await dropEdges(options), [])
    }
    finally {
      await options.close()
    }
  })

  test('the list lifts over the page and back', async () => {
    const options = await open([BLOOD])
    try {
      const expanded = () => options.page.evaluate(id => document.querySelector(`[data-list="${id}"]`).dataset.expanded !== undefined, LIST)
      await options.press(await options.action(await options.list(LIST), 'expand'))
      await until('the list to lift', expanded)
      await options.press(await options.action(await options.list(LIST), 'expand'))
      await until('the list to go back', async () => !await expanded())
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
