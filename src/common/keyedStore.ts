import { isContextInvalidatedError } from './extensionContext.ts'

/** The part of a storage area a keyed store uses. */
export interface KeyedArea {
  get: (keys: string | string[]) => Promise<Record<string, unknown>>
  set: (items: Record<string, unknown>) => Promise<void>
  remove: (keys: string | string[]) => Promise<void>
  getKeys: () => Promise<string[]>
}

/**
 * Entries of one kind, each stored under a key of its own: a prefix, then the
 * entry's id as it is. Reading or writing one entry touches that entry's key
 * alone, so two pages writing different entries at once both keep their write.
 */
export interface KeyedStore<T> {
  /** The storage key the entry `id` is kept under. */
  key: (id: string) => string
  /** The ids stored, from the key names alone. */
  ids: () => Promise<string[]>
  read: (id: string) => Promise<T | undefined>
  /** The entries stored of `ids`, by id. */
  readMany: (ids: readonly string[]) => Promise<{ [id: string]: T }>
  /**
   * Every entry, by id. A key listed and gone by the time it is read is an
   * entry on its way to another key, so the keys are listed and read once more.
   * A key that is there and holds nothing readable is not such a sign.
   */
  readAll: () => Promise<{ [id: string]: T }>
  /**
   * Writes what `next` makes of the entry stored now, read just before the
   * write; null writes nothing. `after` is the entry written, undefined when
   * none was.
   */
  update: (id: string, next: (current: T | undefined) => T | null) => Promise<{ before: T | undefined, after: T | undefined }>
  /** Removes the entry, and hands back what it held. */
  remove: (id: string) => Promise<T | undefined>
  /**
   * Sets each entry `plan` did not hand back as the object it was given, then
   * removes each it dropped. A stop between the two leaves both stored. An id
   * is an entry's own property name, `constructor` like any other.
   */
  rewrite: (plan: (all: { [id: string]: T }) => { [id: string]: T }) => Promise<void>
  /** The entries of this store in a storage change event. Pure. */
  changes: (raw: Record<string, { oldValue?: unknown, newValue?: unknown }>) => Map<string, { before?: T, after?: T }>
}

/**
 * A {@link KeyedStore} of the keys starting with `prefix` in the storage area
 * `area` answers with, asked for on every call. A key holding null holds no
 * entry.
 *
 * `legacyMap` is the storage key of the one value an older build kept every
 * entry in, by id. While that value is stored, an entry it holds and no key
 * does is read from it, so a page reads the same entries before the map is
 * split into keys as after. Asking for it costs a read of the key names, or a
 * key more in a read already being made, and nothing once it is gone.
 *
 * The map is written in one case: an entry it holds that `remove` or
 * `rewrite` takes away is taken out of it, in a write of the map without it.
 * Left in, the entry would still be read, and stored again when the map is
 * split. The entry's key is removed whether or not the read found it there,
 * since the split may have stored it since.
 *
 * On a page the extension was reloaded under, storage rejects every call, or
 * `area` itself throws as a call would: reads then answer empty and writes do
 * nothing, as `createStorage` has it.
 */
export function createKeyedStore<T>(prefix: string, area: () => KeyedArea, legacyMap?: string): KeyedStore<T> {
  const key = (id: string): string => `${prefix}${id}`

  /** The entries of the map this store replaces, where `raw` holds it. */
  const legacy = (raw: Record<string, unknown>): { [id: string]: unknown } =>
    legacyMap === undefined ? {} : mapEntries(raw[legacyMap])

  async function reach<R>(call: (area: KeyedArea) => Promise<R>, orphaned: R): Promise<R> {
    try {
      return await call(area())
    }
    catch (error) {
      if (!isContextInvalidatedError(error))
        throw error
      return orphaned
    }
  }

  /** Whether the write was made. */
  const write = (call: (area: KeyedArea) => Promise<void>): Promise<boolean> =>
    reach(async (reached) => {
      await call(reached)
      return true
    }, false)

  const listKeys = (): Promise<string[]> => reach(reached => reached.getKeys(), [])
  const ownIds = (keys: readonly string[]): string[] =>
    keys.filter(stored => stored.startsWith(prefix)).map(stored => stored.slice(prefix.length))

  /**
   * With the map stored, the keys are listed again once the map is read: a
   * split that lands between a listing and the read leaves the map empty and
   * its entries under keys the listing was made too early to hold.
   */
  async function ids(): Promise<string[]> {
    const keys = await listKeys()
    if (legacyMap === undefined || !keys.includes(legacyMap))
      return ownIds(keys)
    const map = legacy(await reach(reached => reached.get([legacyMap]), {}))
    const own = ownIds(await listKeys())
    const held = new Set(own)
    return [...own, ...Object.keys(map).filter(id => map[id] != null && !held.has(id))]
  }

  /** What storage holds of `wanted`: the readable entries, what was read, and the map's entries. */
  async function load(wanted: readonly string[]): Promise<Loaded<T>> {
    if (!wanted.length)
      return { entries: {}, raw: {}, map: {} }
    const asked = wanted.map(key)
    if (legacyMap !== undefined)
      asked.push(legacyMap)
    const raw = await reach(reached => reached.get(asked), {})
    const map = legacy(raw)
    const entries: { [id: string]: T } = {}
    for (const id of wanted) {
      const value = raw[key(id)] ?? (Object.hasOwn(map, id) ? map[id] : undefined)
      if (value != null)
        entries[id] = value as T
    }
    return { entries, raw, map }
  }

  /** The map without `gone`, as the write that takes them out of it: nothing where it holds none of them. */
  function mapWithout(map: { [id: string]: unknown }, gone: readonly string[]): Record<string, unknown> {
    if (legacyMap === undefined || !gone.some(id => Object.hasOwn(map, id)))
      return {}
    return { [legacyMap]: Object.fromEntries(Object.entries(map).filter(([id]) => !gone.includes(id))) }
  }

  const readMany = async (wanted: readonly string[]): Promise<{ [id: string]: T }> => (await load(wanted)).entries

  async function read(id: string): Promise<T | undefined> {
    const found = await readMany([id])
    return Object.hasOwn(found, id) ? found[id] : undefined
  }

  async function readAll(): Promise<{ [id: string]: T }> {
    const listed = await ids()
    const { entries, raw, map } = await load(listed)
    const there = listed.every(id => Object.hasOwn(raw, key(id)) || Object.hasOwn(map, id))
    return there ? entries : readMany(await ids())
  }

  return {
    key,
    ids,
    read,
    readMany,
    readAll,

    async update(id, next) {
      const before = await read(id)
      const after = next(before)
      if (after === null)
        return { before, after: undefined }
      const written = await write(reached => reached.set({ [key(id)]: after }))
      return { before, after: written ? after : undefined }
    },

    async remove(id) {
      const { entries, map } = await load([id])
      const before = Object.hasOwn(entries, id) ? entries[id] : undefined
      const mapLeft = mapWithout(map, [id])
      if (Object.keys(mapLeft).length && !await write(reached => reached.set(mapLeft)))
        return before
      if (before !== undefined)
        await write(reached => reached.remove(key(id)))
      return before
    },

    async rewrite(plan) {
      const { entries: all, map } = await load(await ids())
      const next = plan(all)
      const dropped = Object.keys(all).filter(id => !Object.hasOwn(next, id))
      const sets: Record<string, unknown> = mapWithout(map, dropped)
      for (const [id, value] of Object.entries(next)) {
        if (value !== all[id])
          sets[key(id)] = value
      }
      if (Object.keys(sets).length && !await write(reached => reached.set(sets)))
        return
      if (dropped.length)
        await write(reached => reached.remove(dropped.map(key)))
    },

    changes(raw) {
      const out = new Map<string, { before?: T, after?: T }>()
      for (const [stored, change] of Object.entries(raw)) {
        if (!stored.startsWith(prefix))
          continue
        out.set(stored.slice(prefix.length), {
          ...(change.oldValue === undefined ? {} : { before: change.oldValue as T }),
          ...(change.newValue === undefined ? {} : { after: change.newValue as T }),
        })
      }
      return out
    },
  }
}

/** What one read of storage found of the entries asked for. */
interface Loaded<T> {
  /** The readable entries, by id: its key's, else the map's. */
  entries: { [id: string]: T }
  /** The keys read, as storage answered. */
  raw: Record<string, unknown>
  /** The entries of the map the store replaces, as it was in that read. */
  map: { [id: string]: unknown }
}

/** Whether `value` is an object holding properties by name, and no array. */
export function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** The entries of `map`, one value holding every entry by id: none for a value that is not such a map. Pure. */
export function mapEntries(map: unknown): { [id: string]: unknown } {
  return isPlainObject(map) ? map : {}
}
