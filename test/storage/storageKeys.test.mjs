import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import { storageKeys } from '../../src/common/storageKeys.ts'
import { installMemoryBrowser } from './memoryArea.mjs'

describe('storageKeys', () => {
  const { stores } = installMemoryBrowser()

  test('names every key in storage.local, and none of another area', async () => {
    Object.assign(stores.local, { 'option.a': 1, 'blurb.x': { html: '' } })
    stores.sync.elsewhere = true
    assert.deepEqual(await storageKeys(), ['blurb.x', 'option.a'])
  })

  test('reads no value to do it', async () => {
    const { local } = globalThis.browser.storage
    const read = local.get
    let reads = 0
    local.get = (keys) => {
      reads++
      return read(keys)
    }
    try {
      await storageKeys()
    }
    finally {
      local.get = read
    }
    assert.equal(reads, 0)
  })

  test('names none on a page the extension was reloaded under', async () => {
    const { runtime, storage } = globalThis.browser
    const { id } = runtime
    const { local } = storage
    runtime.id = undefined
    storage.local = { getKeys: () => Promise.reject(new Error('Extension context invalidated.')) }
    try {
      assert.deepEqual(await storageKeys(), [])
      // The context can go between the check and the call.
      runtime.id = id
      assert.deepEqual(await storageKeys(), [])
    }
    finally {
      runtime.id = id
      storage.local = local
    }
  })

  test('a real storage failure still surfaces', async () => {
    const { storage } = globalThis.browser
    const { local } = storage
    storage.local = { getKeys: () => Promise.reject(new Error('The storage backend is corrupt')) }
    try {
      await assert.rejects(() => storageKeys(), /corrupt/)
    }
    finally {
      storage.local = local
    }
  })
})
