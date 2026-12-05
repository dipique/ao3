import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import { countdown, WAIT_WORDS } from '../../src/content_script/archiveFetch.ts'
import { REMOVAL_RETRY_LINE, removalRetryView } from '../../src/options_ui/model/removalRetry.ts'

const NOW = 1_800_000_000_000

const progress = (fields = {}) => ({ done: 3, total: 9, waitingUntil: null, waitReason: null, ...fields })

/** Retry Failed Removals, as the Marked for Later tile shows it running: a site export job's line. */
describe('removalRetryView', () => {
  test('with none running, there is no line', () => {
    assert.equal(removalRetryView(null, NOW).state, 'idle')
  })

  test('counts the works AO3 has been asked about, out of all of them', () => {
    const view = removalRetryView(progress(), NOW)
    assert.equal(view.state, 'running')
    assert.equal(view.line, REMOVAL_RETRY_LINE.running)
    assert.deepEqual([view.done, view.total], [3, 9])
    assert.ok(view.label, 'the bar is named')
  })

  test('a refusal being sat out says so, with how long is left', () => {
    const view = removalRetryView(progress({ waitingUntil: NOW + 30_000, waitReason: 'refused' }), NOW)
    assert.equal(view.state, 'waiting')
    assert.equal(view.line, WAIT_WORDS.refused)
    assert.equal(view.countdown, countdown(30_000))
  })

  test('once Stop is pressed, it says it is stopping in place of any countdown', () => {
    const view = removalRetryView(progress({ waitingUntil: NOW + 30_000, waitReason: 'refused' }), NOW, true)
    assert.equal(view.line, REMOVAL_RETRY_LINE.stopping)
    assert.equal(view.countdown, undefined)
  })
})
