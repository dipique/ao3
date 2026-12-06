import assert from 'node:assert/strict'
import { afterEach, before, beforeEach, describe, test } from 'node:test'

import { api, ApiError } from '../../src/common/api.ts'

/**
 * Messages sent through `api`, delivered to `api`'s own listener the way the
 * browser delivers them between contexts.
 *
 * The fake keeps the browser's contract: a listener that returns `true` holds
 * the channel and answers later through `sendResponse`; where none holds it, the
 * sender is answered with nothing; and a tab with no listener at all rejects.
 * Every hop is a promise, so a message that is answered has settled once the
 * microtasks have run, and one still pending after that is a sender left
 * waiting.
 */

const listeners = new Set()

function deliver(message) {
  return new Promise((resolve, reject) => {
    if (!listeners.size)
      return reject(new Error('Could not establish connection. Receiving end does not exist.'))
    let held = false
    for (const listener of listeners)
      held = listener(message, {}, resolve) === true || held
    if (!held)
      resolve(undefined)
  })
}

before(() => {
  globalThis.browser = {
    runtime: {
      id: 'test',
      onMessage: {
        addListener: l => listeners.add(l),
        removeListener: l => listeners.delete(l),
        hasListener: l => listeners.has(l),
      },
      sendMessage: async message => deliver(message),
    },
    tabs: {
      sendMessage: async (_tabId, message) => deliver(message),
    },
  }
})

let consoleError
beforeEach(() => {
  consoleError = console.error
  console.error = () => {}
})
afterEach(() => {
  console.error = consoleError
})

/** How a promise stands once everything already queued has run. */
async function settled(promise) {
  const pending = Symbol('pending')
  const outcome = promise.then(value => ({ value }), error => ({ error }))
  return Promise.race([outcome, new Promise(resolve => setImmediate(() => resolve(pending)))]).then(result => result === pending ? 'pending' : result)
}

describe('api messages', () => {
  test('a handler that throws rejects its sender with the handler\'s message', async () => {
    api.dispatchThrows.addListener(async () => {
      throw new Error('Backup not found')
    })
    const result = await settled(api.dispatchThrows.sendToBackground())
    assert.notEqual(result, 'pending', 'the sender is answered')
    assert.ok(result.error instanceof ApiError)
    assert.equal(result.error.message, 'Backup not found')
  })

  test('a handler that returns nothing resolves its sender', async () => {
    api.dispatchVoid.addListener(async () => {})
    assert.deepEqual(await settled(api.dispatchVoid.sendToBackground()), { value: undefined })
  })

  test('a falsy value reaches the sender as it is', async () => {
    api.dispatchFalse.addListener(async () => false)
    assert.deepEqual(await settled(api.dispatchFalse.sendToBackground()), { value: false })
  })

  test('the handler is given the sender\'s arguments, and its value comes back', async () => {
    api.dispatchEcho.addListener(async (a, b) => ({ a, b }))
    assert.deepEqual(await settled(api.dispatchEcho.sendToBackground('x', 2)), { value: { a: 'x', b: 2 } })
  })

  test('a message to a tab is answered the same way', async () => {
    api.dispatchTab.addListener(async form => ({ ok: true, form }))
    assert.deepEqual(await settled(api.dispatchTab.sendToTab(7, 'f')), { value: { ok: true, form: 'f' } })
  })

  test('every method shares one listener', () => {
    api.dispatchOne.addListener(async () => 1)
    api.dispatchTwo.addListener(async () => 2)
    assert.equal(listeners.size, 1)
  })

  test('the listener does not hold the channel for a method with no handler here', () => {
    api.dispatchKnown.addListener(async () => 1)
    const [listener] = listeners
    let responded = false
    assert.equal(listener({ dispatchUnknown: [] }, {}, () => responded = true), false)
    assert.equal(responded, false)
  })

  test('a method with no handler here leaves its sender answered with nothing', async () => {
    assert.deepEqual(await settled(api.dispatchNobody.sendToBackground()), { value: undefined })
  })

  test('a second handler for one method is refused', () => {
    api.dispatchTwice.addListener(async () => 1)
    assert.throws(() => api.dispatchTwice.addListener(async () => 2))
  })
})
