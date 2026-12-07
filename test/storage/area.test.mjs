import assert from 'node:assert/strict'
import { before, describe, test } from 'node:test'

import { installMemoryBrowser } from './memoryArea.mjs'

// storage.ts and logger.ts touch `browser` at module-load time, so the mock must
// exist on globalThis *before* the dynamic import below evaluates them.

describe('createStorage honors the configured area', () => {
  let createStorage, mock

  before(async () => {
    mock = installMemoryBrowser()
    ;({ createStorage } = await import('../../src/common/storage.ts'))
  })

  test('set() writes to the configured area, not always local', async () => {
    const store = createStorage({ area: 'sync', name: 'T', prefix: 't.', defaults: { a: 1 } })
    await store.set({ a: 42 })

    assert.equal(mock.stores.sync['t.a'], 42, 'value should land in the sync area')
    assert.equal('t.a' in mock.stores.local, false, 'value must NOT land in local')
  })

  test('get() reads from the configured area with defaults applied', async () => {
    const store = createStorage({ area: 'sync', name: 'T', prefix: 't.', defaults: { a: 1, b: 'x' } })
    mock.stores.sync['t.a'] = 7
    const all = await store.get()
    assert.deepEqual(all, { a: 7, b: 'x' }, 'present key from sync, missing key from defaults')
  })

  test('get() hands out a copy of a default, not the default itself', async () => {
    // A key that was never written answers from `defaults`. Handing the entry
    // itself back means a caller that edits what it got — the first rule added
    // from the right-click menu, before `option.rules` has ever been stored —
    // is editing the defaults every later reader in this context sees, including
    // the copy the sync codec prunes against.
    const defaults = { list: [{ a: 1 }], flag: false }
    const store = createStorage({ area: 'sync', name: 'T', prefix: 'c.', defaults })

    const first = await store.get('list')
    first.push({ a: 2 })
    first[0].a = 99

    assert.deepEqual(defaults.list, [{ a: 1 }], 'the defaults must be untouched')
    assert.deepEqual(await store.get('list'), [{ a: 1 }], 'a later read must not see the edit')
    assert.equal(await store.get('flag'), false, 'primitives still come back as themselves')
  })

  test('the change listener fires only for the matching area', async () => {
    const store = createStorage({ area: 'sync', name: 'T', prefix: 't.', defaults: { a: 1 } })
    const seen = []
    store.addListener(change => seen.push(change))

    // A write to a DIFFERENT area must be ignored.
    await globalThis.browser.storage.local.set({ 't.a': 100 })
    assert.deepEqual(seen, [], 'local change must not notify a sync-area store')

    // A write to the configured area must be delivered.
    await globalThis.browser.storage.sync.set({ 't.a': 200 })
    assert.deepEqual(seen, [{ a: 200 }], 'sync change must notify a sync-area store')

    store.removeListener(() => {})
  })

  test('the change listener is given each changed key\'s previous value, its default where none was stored', async () => {
    const store = createStorage({ area: 'sync', name: 'T', prefix: 'p.', defaults: { a: 1, list: [0], skip: 0 }, ignoredEvents: ['skip'] })
    const seen = []
    const listener = (change, previous) => seen.push({ change, previous })
    store.addListener(listener)

    await globalThis.browser.storage.sync.set({ 'p.a': 2, 'p.list': [1], 'p.skip': 5 })
    await globalThis.browser.storage.sync.set({ 'p.a': 3 })

    assert.deepEqual(seen, [
      { change: { a: 2, list: [1] }, previous: { a: 1, list: [0] } },
      { change: { a: 3 }, previous: { a: 2 } },
    ])
    store.removeListener(listener)
  })
})

describe('createStorage survives an orphaned extension context', () => {
  let createStorage, mock

  before(async () => {
    mock = installMemoryBrowser()
    ;({ createStorage } = await import('../../src/common/storage.ts'))
  })

  /** Reproduce a reloaded extension: runtime.id goes, every call rejects. */
  function orphan() {
    const restore = { id: globalThis.browser.runtime.id, local: globalThis.browser.storage.local }
    globalThis.browser.runtime.id = undefined
    const dead = () => Promise.reject(new Error('Extension context invalidated.'))
    globalThis.browser.storage.local = { get: dead, set: dead, remove: dead, clear: dead }
    return () => {
      globalThis.browser.runtime.id = restore.id
      globalThis.browser.storage.local = restore.local
    }
  }

  test('get() falls back to defaults instead of rejecting', async () => {
    const store = createStorage({ area: 'local', name: 'T', prefix: 'o.', defaults: { a: 1, b: 'x' } })
    const restore = orphan()
    try {
      assert.deepEqual(await store.get(), { a: 1, b: 'x' })
      assert.equal(await store.get('a'), 1)
    }
    finally {
      restore()
    }
  })

  test('set() is dropped instead of rejecting', async () => {
    const store = createStorage({ area: 'local', name: 'T', prefix: 'o.', defaults: { a: 1 } })
    const restore = orphan()
    try {
      await store.set({ a: 99 })
    }
    finally {
      restore()
    }
    assert.equal('o.a' in mock.stores.local, false, 'nothing should have been written')
  })

  test('subscribing does not throw', async () => {
    const store = createStorage({ area: 'local', name: 'T', prefix: 'o.', defaults: { a: 1 } })
    const restore = orphan()
    try {
      store.addListener(() => {})
      store.removeListener(() => {})
    }
    finally {
      restore()
    }
  })

  test('a real storage failure still surfaces', async () => {
    // Only the invalidated-context error is swallowed — a genuine bug must not
    // be quietly turned into "here are your defaults".
    const store = createStorage({ area: 'local', name: 'T', prefix: 'o.', defaults: { a: 1 } })
    const real = globalThis.browser.storage.local
    globalThis.browser.storage.local = { ...real, get: () => Promise.reject(new Error('QUOTA_BYTES exceeded')) }
    try {
      await assert.rejects(() => store.get(), /QUOTA_BYTES/)
    }
    finally {
      globalThis.browser.storage.local = real
    }
  })
})
