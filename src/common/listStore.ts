import type { StoredList } from './cache.ts'
import type { KeyedArea, KeyedStore } from './keyedStore.ts'

import { isExtensionContextValid } from './extensionContext.ts'
import { createKeyedStore, isPlainObject, mapEntries } from './keyedStore.ts'

/** A stored list is kept under this, then its key. */
export const LIST_PREFIX = 'list.'
/** What a stored list failed to find is kept under this, then the list's key. */
export const LIST_MISSES_PREFIX = 'listMisses.'
/** The dates of a work's chapters are kept under this, then the work's id. */
export const CHAPTER_DATES_PREFIX = 'chapterDates.'

/** The one value an older build kept every stored list in, by list key. */
const LEGACY_LISTS = 'cache.searchLists'
/** The one value an older build kept what each list failed to find in, by list key. */
const LEGACY_MISSES = 'cache.searchMisses'
/** The one value an older build kept every work's chapter dates in, by work id. */
const LEGACY_CHAPTER_DATES = 'cache.chapterDates'

/** The storage keys of the maps an older build kept ({@link moveLegacyMaps}). */
export const LEGACY_MAP_KEYS: readonly string[] = [LEGACY_LISTS, LEGACY_MISSES, LEGACY_CHAPTER_DATES]

/** `storage.local`, failing as a call to it would on a page the extension was reloaded under. */
function local(): KeyedArea {
  if (!isExtensionContextValid())
    throw new Error('Extension context invalidated.')
  return browser.storage.local
}

/**
 * The search view's stored lists, by key: the source a list was read from, such
 * as `marked-for-later:USERID` or a listing's address. A later visit draws the
 * view from the stored list while a new read runs. A list holds work keys only;
 * the blurbs are shared between lists (see {@link StoredList}).
 *
 * Each list is a storage key of its own, so two pages writing different lists
 * at once both keep their write. A list still in the map an older build kept is
 * read from there until {@link moveLegacyMaps} has moved it.
 */
export const lists: KeyedStore<StoredList> = createKeyedStore(LIST_PREFIX, local, LEGACY_LISTS)

/**
 * The work ids a search view went looking for in its listing and did not find,
 * by list key, delta-packed like the marks. Only a view that knows its works
 * before it reads has any: the read list, whose works are the reader's marks
 * and whose listing is AO3's history, where a work marked read without being
 * opened, or read before a history was cleared, is simply not there.
 *
 * Recorded so that an automatic reload doesn't go looking for them again. A
 * work that isn't in the history can only be found by reading all of it, and
 * doing that on a timer for a handful of works that will never turn up is
 * exactly the cost the timer exists to avoid. The Refresh button still looks.
 */
export const misses: KeyedStore<string> = createKeyedStore(LIST_MISSES_PREFIX, local, LEGACY_MISSES)

/**
 * When each chapter of a work was published, by work id, in chapter order: what
 * the work's chapter index says, read once and again when the work has a
 * chapter these lack. Dates still in the map an older build kept are read from
 * there until {@link moveLegacyMaps} has moved them.
 */
export const chapterDates: KeyedStore<string[]> = createKeyedStore(CHAPTER_DATES_PREFIX, local, LEGACY_CHAPTER_DATES)

const isList = (value: unknown): value is StoredList => isPlainObject(value)
const isMisses = (value: unknown): value is string => typeof value === 'string'
const isDates = (value: unknown): value is string[] => Array.isArray(value)

/** When `list`, a stored list as storage holds it, was read: before any other, where it does not say. */
export function listReadAt(list: { scrapedAt?: unknown }): number {
  return typeof list.scrapedAt === 'number' ? list.scrapedAt : 0
}

/** The entries of `map` that `readable` passes, by id. */
function readableEntries<T>(map: unknown, readable: (value: unknown) => value is T): [id: string, entry: T][] {
  return Object.entries(mapEntries(map)).filter((entry): entry is [string, T] => readable(entry[1]))
}

/**
 * The move of the maps an older build kept, where `items` holds them, to a key
 * per entry: the keys to write, the keys to remove, and the maps to remove.
 * `stored` is what the keys the maps would fill hold now; a value there that
 * cannot be read as an entry counts as absent, and an entry of a map that
 * cannot be is not written.
 *
 * A key and a map can both hold a list. Either a page stored the list under
 * its key after this build arrived and before the move, or an older build ran
 * on this storage since the move and kept a map of its own. So neither side is
 * the newer by rule:
 *
 * - **A list** in the map is written where no list is stored under its key, or
 *   the map's was read later.
 * - **What a list failed to find** goes with the copy of the list that is kept.
 *   The map's is written where the map's list is. Where the stored list is
 *   kept, what is stored for it stays as it is, nothing included, and the
 *   map's is dropped. Where the map holds no list for the key, the map's is
 *   written only if nothing is stored under the key, list or otherwise. Where
 *   the map's list replaces a stored one and the map records nothing it failed
 *   to find, what is stored for it is removed.
 * - **A work's chapter dates** stored under the work's key are kept, and the
 *   map's are written where none are.
 *
 * The oldest builds kept the chapter dates' map as text. That one is left out
 * of the maps to remove: the migration that parses it runs on install, update
 * and import, and the move may come before it.
 *
 * Pure.
 */
export function planLegacyMapsSplit(items: { [key: string]: unknown }, stored: { [storageKey: string]: unknown }): { writes: { [storageKey: string]: unknown }, removes: string[], maps: string[] } {
  const writes: { [storageKey: string]: unknown } = {}
  const removes: string[] = []
  const missed = new Map(readableEntries(items[LEGACY_MISSES], isMisses))

  for (const [id, list] of readableEntries(items[LEGACY_LISTS], isList)) {
    const held = stored[LIST_PREFIX + id]
    const replaces = isList(held)
    if (replaces && listReadAt(list) <= listReadAt(held))
      continue
    writes[LIST_PREFIX + id] = list
    if (replaces && !missed.has(id) && stored[LIST_MISSES_PREFIX + id] !== undefined)
      removes.push(LIST_MISSES_PREFIX + id)
  }
  for (const [id, packed] of missed) {
    const nothingStored = !isList(stored[LIST_PREFIX + id]) && !isMisses(stored[LIST_MISSES_PREFIX + id])
    if (LIST_PREFIX + id in writes || nothingStored)
      writes[LIST_MISSES_PREFIX + id] = packed
  }
  for (const [id, dates] of readableEntries(items[LEGACY_CHAPTER_DATES], isDates)) {
    if (!isDates(stored[CHAPTER_DATES_PREFIX + id]))
      writes[CHAPTER_DATES_PREFIX + id] = dates
  }
  const asText = (key: string): boolean => key === LEGACY_CHAPTER_DATES && typeof items[key] === 'string'
  return { writes, removes, maps: LEGACY_MAP_KEYS.filter(key => key in items && !asText(key)) }
}

/** The storage keys the entries of the maps in `items` would fill, or that go with one that would. */
function keysTheMapsFill(items: { [key: string]: unknown }): string[] {
  const listed = new Set([LEGACY_LISTS, LEGACY_MISSES].flatMap(key => Object.keys(mapEntries(items[key]))))
  return [
    ...[...listed].flatMap(id => [LIST_PREFIX + id, LIST_MISSES_PREFIX + id]),
    ...Object.keys(mapEntries(items[LEGACY_CHAPTER_DATES])).map(id => CHAPTER_DATES_PREFIX + id),
  ]
}

/**
 * Storage items with each map an older build kept split into a key per entry:
 * a settings file that build saved, as this build stores it. Where the items
 * hold an entry both ways, {@link planLegacyMapsSplit} decides between them,
 * the items' own keys being what is stored. Items holding no such map are
 * handed back as they are. Pure.
 */
export function withLegacyMapsSplit(items: { [key: string]: unknown }): { [key: string]: unknown } {
  const { writes, removes, maps } = planLegacyMapsSplit(items, items)
  if (!maps.length)
    return items
  const gone = new Set([...maps, ...removes])
  return { ...Object.fromEntries(Object.entries(items).filter(([key]) => !gone.has(key))), ...writes }
}

/**
 * The storage keys an import of `items` leaves stale: a list the items hold
 * comes with what the items say it failed to find, so what is stored for it
 * and the items leave out is to be removed. `items` are as this build stores
 * them ({@link withLegacyMapsSplit}). Pure.
 */
export function missesAnImportDrops(items: { [key: string]: unknown }): string[] {
  return Object.keys(items)
    .filter(key => key.startsWith(LIST_PREFIX))
    .map(key => LIST_MISSES_PREFIX + key.slice(LIST_PREFIX.length))
    .filter(key => !(key in items))
}

let moving: Promise<void> = Promise.resolve()

/**
 * Move the maps an older build kept in `area` to a key per entry
 * ({@link planLegacyMapsSplit}). With no map stored it is one read.
 *
 * The keys and each map emptied go in one `set`, which a browser applies
 * whole, and the emptied maps are removed after it. So a run that stops
 * between the two leaves maps holding nothing, which bring nothing back on the
 * next run: a list removed meanwhile stays removed. A `set` that fails leaves
 * the maps as they were, still read by every page, and fails the run.
 *
 * What the plan removes goes before the `set`: the run after one that stopped
 * past it finds the maps empty and plans nothing.
 *
 * A run waits for the one before it, so two started together move once.
 */
export function moveLegacyMaps(area: KeyedArea): Promise<void> {
  const run = moving.then(() => moveMaps(area))
  moving = run.catch(() => {})
  return run
}

async function moveMaps(area: KeyedArea): Promise<void> {
  const held = await area.get([...LEGACY_MAP_KEYS])
  if (!LEGACY_MAP_KEYS.some(key => key in held))
    return
  const fills = keysTheMapsFill(held)
  const { writes, removes, maps } = planLegacyMapsSplit(held, fills.length ? await area.get(fills) : {})
  if (removes.length)
    await area.remove(removes)
  if (Object.keys(writes).length)
    await area.set({ ...writes, ...Object.fromEntries(maps.map(key => [key, {}])) })
  if (maps.length)
    await area.remove(maps)
}

/**
 * Which of `stored` the list key `wanted` names, whatever case either is spelt
 * in: the one of that very key, otherwise the one read last, the first of
 * those read at one time. Null where none is alike. Pure.
 */
export function keyIgnoringCase(wanted: string, stored: readonly { key: string, scrapedAt: number }[]): string | null {
  const folded = wanted.toLowerCase()
  const alike = stored.filter(list => list.key.toLowerCase() === folded)
  const exact = alike.find(list => list.key === wanted)
  const last = alike.reduce<{ key: string, scrapedAt: number } | undefined>((kept, list) => (kept && kept.scrapedAt >= list.scrapedAt ? kept : list), undefined)
  return (exact ?? last)?.key ?? null
}

/**
 * The key the list `wanted` names is stored under, whatever case either is
 * spelt in ({@link keyIgnoringCase}); null while none is stored. A reader's
 * list is keyed by their name as the page that stored it spelt it.
 */
export async function listKeyIgnoringCase(wanted: string): Promise<string | null> {
  const folded = wanted.toLowerCase()
  const alike = (await lists.ids()).filter(key => key.toLowerCase() === folded)
  const held = alike.length > 1 && !alike.includes(wanted) ? await lists.readMany(alike) : {}
  return keyIgnoringCase(wanted, alike.map(key => ({ key, scrapedAt: listReadAt(held[key] ?? {}) })))
}
