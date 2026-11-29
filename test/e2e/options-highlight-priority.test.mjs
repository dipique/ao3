import assert from 'node:assert/strict'
import { after, before, describe, test } from 'node:test'

import { HIGHLIGHT_PRIORITY_NOTE } from '../../src/options_ui/model/ruleEditor.ts'
import { mentions, skip, startOptions } from './optionsPage.mjs'
import { RuleEditor } from './ruleEditor.mjs'

/**
 * A Highlight rule has a priority, which only weighs in a work's score: the
 * editor offers the box with a note saying so, and saving stores it.
 */
describe('options UI — a highlight rule\'s priority', { skip }, () => {
  let session

  before(async () => {
    session = await startOptions()
  }, { timeout: 180000 })

  after(() => session?.close())

  test('is edited in the rule editor, with its note, and stored', async () => {
    const options = await session.open({
      seed: { 'option.rules': { enabled: true, colors: {}, filters: [{ target: 'F', value: 'Fluff', matcher: 'exact', behavior: 'highlight' }] } },
      hash: '#rules',
    })
    try {
      const editor = new RuleEditor(options)
      assert.equal(await editor.openEdit('Fluff'), true)
      const dialog = await editor.dialog()
      const note = await dialog.$('[data-priority-note="highlight"]')
      assert.ok(note, 'the priority box has the highlight note')
      assert.ok(mentions(await options.text(note), HIGHLIGHT_PRIORITY_NOTE))
      await (await options.action(dialog, 'increment')).click()
      await (await options.action(dialog, 'increment')).click()
      await editor.save()
      assert.deepEqual(await editor.written('Fluff'), { target: 'F', value: 'Fluff', matcher: 'exact', behavior: 'highlight', priority: 2 })
    }
    finally {
      await options.close()
    }
  })
})
