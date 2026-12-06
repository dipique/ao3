import assert from 'node:assert/strict'
import { afterEach, beforeEach, describe, test } from 'node:test'

import { answer, ApiError, unwrap } from '../../src/common/api.ts'

/**
 * The two decisions every message between the extension's contexts goes
 * through: what the receiver sends back, and what the sender makes of it.
 */

let logged
let consoleError
beforeEach(() => {
  logged = []
  consoleError = console.error
  console.error = (...args) => logged.push(args)
})
afterEach(() => {
  console.error = consoleError
})

const handlersOf = entries => new Map(Object.entries(entries))

describe('answer', () => {
  for (const [label, value] of [['a value', { buildId: 'b' }], ['undefined', undefined], ['false', false], ['0', 0], ['an empty string', ''], ['null', null], ['an empty array', []]]) {
    test(`a handler returning ${label} is answered with it`, async () => {
      const reply = await answer(handlersOf({ get: async () => value }), { get: [] })
      assert.deepEqual(reply, { ao3eReply: 'value', value })
    })
  }

  test('a value with an ok field of its own is carried inside the envelope', async () => {
    const reply = await answer(handlersOf({ set: async () => ({ ok: false, reason: 'newer-version' }) }), { set: [] })
    assert.deepEqual(reply, { ao3eReply: 'value', value: { ok: false, reason: 'newer-version' } })
  })

  test('the handler is called with the message\'s arguments', async () => {
    const calls = []
    await answer(handlersOf({ restore: async (...args) => calls.push(args) }), { restore: ['backup.1', 2] })
    assert.deepEqual(calls, [['backup.1', 2]])
  })

  test('a handler that throws an error is answered with its name and message, and the error is logged', async () => {
    const error = new TypeError('Backup not found')
    const reply = await answer(handlersOf({ restore: async () => {
      throw error
    } }), { restore: ['k'] })
    assert.deepEqual(reply, { ao3eReply: 'error', name: 'TypeError', message: 'Backup not found' })
    assert.ok(logged.some(args => args.includes(error)), 'the error itself is logged, stack and all')
  })

  test('a handler that throws something other than an error is answered with it as text', async () => {
    const reply = await answer(handlersOf({ restore: async () => {
      // eslint-disable-next-line no-throw-literal
      throw 'quota'
    } }), { restore: [] })
    assert.deepEqual(reply, { ao3eReply: 'error', name: 'Error', message: 'quota' })
  })

  test('a handler that throws before its first await is still answered', async () => {
    const reply = await answer(handlersOf({ restore: () => {
      throw new Error('at once')
    } }), { restore: [] })
    assert.deepEqual(reply, { ao3eReply: 'error', name: 'Error', message: 'at once' })
  })

  test('a message for a method with no handler here is not answered', () => {
    assert.equal(answer(handlersOf({ get: async () => 1 }), { other: [] }), undefined)
  })

  for (const [label, message] of [['undefined', undefined], ['null', null], ['a string', 'get'], ['a number', 1], ['an array', [['get']]], ['args that are not an array', { get: 'x' }], ['an inherited method name', Object.create({ get: [] })]]) {
    test(`a message that is ${label} is not answered`, () => {
      assert.equal(answer(handlersOf({ get: async () => 1 }), message), undefined)
    })
  }
})

describe('unwrap', () => {
  test('nothing answered reads as undefined', () => {
    assert.equal(unwrap(undefined), undefined)
  })

  for (const [label, value] of [['a value', { buildId: 'b' }], ['undefined', undefined], ['false', false], ['0', 0], ['null', null]]) {
    test(`a value envelope gives ${label}`, () => {
      assert.deepEqual(unwrap({ ao3eReply: 'value', value }), value)
    })
  }

  test('an error envelope throws an ApiError with the handler\'s message', () => {
    assert.throws(() => unwrap({ ao3eReply: 'error', name: 'TypeError', message: 'Backup not found' }), (error) => {
      assert.ok(error instanceof ApiError)
      assert.ok(error instanceof Error)
      assert.equal(error.name, 'ApiError')
      assert.equal(error.message, 'Backup not found')
      return true
    })
  })

  for (const [label, bare] of [['true', true], ['an object with ok: false', { ok: false, reason: 'newer-version', remoteVersion: 3, version: 2 }], ['an object with ok: true', { ok: true }], ['an array', [{ key: 'k' }]], ['a string', 'x'], ['an object with an unknown ao3eReply', { ao3eReply: 'other', value: 1 }]]) {
    test(`a bare reply that is ${label} passes through as it is`, () => {
      assert.deepEqual(unwrap(bare), bare)
    })
  }
})
