/**
 * `browser.storage` kept in memory, for a unit test of a module that reads and
 * writes it. It answers as a browser's does: a value read is a copy, `set`
 * reports each key's previous value where it had one, `remove` and `clear`
 * report what they took out, and `getKeys` lists the keys without their values,
 * sorted.
 */

const copy = value => (value === undefined ? value : structuredClone(value))

function asked(keys, store) {
  if (keys == null)
    return Object.keys(store)
  if (Array.isArray(keys))
    return keys
  return typeof keys === 'object' ? Object.keys(keys) : [keys]
}

/**
 * One storage area over `store`, a plain object the test may read and seed
 * directly. `changed(changes)` hears every change, as `storage.onChanged` would.
 */
export function memoryArea(store = {}, changed = () => {}) {
  const take = (keys) => {
    const changes = {}
    for (const key of keys) {
      if (key in store) {
        changes[key] = { oldValue: store[key] }
        delete store[key]
      }
    }
    if (Object.keys(changes).length)
      changed(changes)
  }
  return {
    get: async (keys) => {
      const out = {}
      for (const key of asked(keys, store)) {
        if (key in store)
          out[key] = copy(store[key])
      }
      if (keys && !Array.isArray(keys) && typeof keys === 'object') {
        for (const [key, fallback] of Object.entries(keys)) {
          if (!(key in out))
            out[key] = fallback
        }
      }
      return out
    },
    set: async (items) => {
      const changes = {}
      for (const [key, value] of Object.entries(items)) {
        changes[key] = key in store ? { oldValue: store[key], newValue: copy(value) } : { newValue: copy(value) }
        store[key] = copy(value)
      }
      changed(changes)
    },
    remove: async keys => take(asked(keys, store)),
    clear: async () => take(Object.keys(store)),
    getKeys: async () => Object.keys(store).sort(),
  }
}

/**
 * `area` with every call to it noted in `calls`, in order, as `[method, argument]`:
 * for a test of what a module asked of storage, and in which order.
 */
export function recorded(area) {
  const calls = []
  const noting = method => (argument) => {
    calls.push(argument === undefined ? [method] : [method, copy(argument)])
    return area[method](argument)
  }
  return { calls, area: Object.fromEntries(Object.keys(area).map(method => [method, noting(method)])) }
}

/**
 * Put a `browser` (and `chrome`) on `globalThis` whose four storage areas are
 * kept in memory, and hand back their stores by area name. For a module that
 * touches `browser` as it loads: install this before importing it.
 */
export function installMemoryBrowser() {
  const stores = { local: {}, sync: {}, session: {}, managed: {} }
  const listeners = new Set()
  const area = name => memoryArea(stores[name], changes => listeners.forEach(listener => listener(changes, name)))
  const browser = {
    // Present in every live extension context: its absence is how a module
    // tells a page the extension was reloaded under.
    runtime: { id: 'test' },
    storage: {
      local: area('local'),
      sync: area('sync'),
      session: area('session'),
      managed: area('managed'),
      onChanged: {
        addListener: listener => listeners.add(listener),
        removeListener: listener => listeners.delete(listener),
        hasListener: listener => listeners.has(listener),
      },
    },
  }
  globalThis.browser = browser
  globalThis.chrome = browser
  return { stores }
}
