import type { CopySettled, LegacySearchSnapshot, SnapshotDescriptor, StoredList } from '#common'
import type { Work } from '#content_script/blurb.js'

import {
  cache,
  copySettled,
  dateFilterSpan,
  dayOf,
  droppedIds,
  isContextInvalidatedError,
  isExtensionContextValid,
  LEGACY_SNAPSHOTS_KEY,
  LIST_VERSION,
  listedIds,
  listsAtCopy,
  mergeWalk,
  options,
  packIds,
  packOrderedIds,
  putOnList,
  takeFromList,
  toShortId,
  unpackIds,
  unpackOrderedIds,
  utcToday,
} from '#common'
import { parseWork } from '#content_script/blurb.js'

import type { ParsedWork } from './blurbStore.ts'
import type { CopyCatchUp } from './catchUp.ts'

import { pruneBlurbs, readBlurbIndex, readParsed, readRecords, rewriteStale, storedContext, storeWorks, worksFromRecords } from './blurbStore.ts'
import { caughtUpAtAfter } from './catchUp.ts'
import { readDeletedWorks, stampDeleted } from './deletedWorks.ts'
import { trustedButForAge } from './freshness.ts'
import { pristineBlurb } from './pristine.ts'

export { normalizeBlurb, pristineBlurb } from './pristine.ts'

/**
 * Persistent lists for the in-memory search view, keyed by an arbitrary source
 * string (e.g. `marked-for-later:USERID`), so a later visit can render the view
 * instantly from storage while a fresh scrape runs in the background.
 *
 * A list holds its works' short ids (`cache.searchLists`); each blurb is stored
 * once, under its work, by the shared store ({@link file://./blurbStore.ts}),
 * however many lists hold it. The functions here keep the names and shapes they
 * had when a list carried its blurbs inline, so their callers never learned the
 * difference.
 */

/** Lists this build can draw. Anything else is kept, and not drawn. */
function readable(list: StoredList | undefined): list is StoredList {
  return !!list && list.v === LIST_VERSION && typeof list.ids === 'string'
}

/**
 * Oldest and newest versions of a list stored the old way — blurbs inline —
 * that the fallback reader will still draw. v1 is v2 without a descriptor.
 */
const LEGACY_VERSIONS = [1, 2] as const

export interface CachedSnapshot {
  scrapedAt: number
  /** See {@link StoredList.caughtUpAt}. */
  caughtUpAt?: number
  works: Work[]
  /** Absent on a list first stored before descriptors existed. */
  descriptor?: SnapshotDescriptor
  /**
   * Works the list names whose blurbs aren't stored — a partial migration, a
   * cache-only import, a race with a discard. They are left out of `works`, and
   * a copy missing some is not one to trust as recent.
   */
  missing: number
}

/** A list's metadata, without paying to read its blurbs. */
export interface SnapshotSummary {
  key: string
  scrapedAt: number
  /** Works held. */
  count: number
  /**
   * The works' ids, in list order. The options page needs them to say how many
   * of *this* list's works are cached ({@link file://../siteExport/workTextCache.ts}
   * keys by work, not by list).
   */
  workIds: string[]
  /** Of those, how many the blurb index says aren't stored — works a refresh would restore. */
  unstored: number
  descriptor?: SnapshotDescriptor
  /** A tracked list's copy: how far it is complete ({@link copySettled}). */
  settled?: CopySettled
}

// ---------------------------------------------------------------------------
// The old layout, for the release that migrates it.
// ---------------------------------------------------------------------------

async function readLegacy(): Promise<{ [key: string]: LegacySearchSnapshot }> {
  if (!isExtensionContextValid())
    return {}
  try {
    const value = (await browser.storage.local.get(LEGACY_SNAPSHOTS_KEY))[LEGACY_SNAPSHOTS_KEY]
    return value && typeof value === 'object' ? value as { [key: string]: LegacySearchSnapshot } : {}
  }
  catch (error) {
    if (isContextInvalidatedError(error))
      return {}
    throw error
  }
}

function legacyReadable(entry: LegacySearchSnapshot | undefined): entry is LegacySearchSnapshot {
  return !!entry && Array.isArray(entry.blurbsHtml)
    && entry.version >= LEGACY_VERSIONS[0] && entry.version <= LEGACY_VERSIONS[1]
}

/**
 * Take `key` out of the old layout, if it is still there — once a list has been
 * written the new way, the copy from before would only come back to haunt the
 * fallback reader.
 */
async function forgetLegacy(key: string): Promise<void> {
  const legacy = await readLegacy()
  if (!(key in legacy))
    return
  delete legacy[key]
  if (Object.keys(legacy).length)
    await browser.storage.local.set({ [LEGACY_SNAPSHOTS_KEY]: legacy })
  else
    await browser.storage.local.remove(LEGACY_SNAPSHOTS_KEY)
}

// ---------------------------------------------------------------------------
// Reading.
// ---------------------------------------------------------------------------

/** Read a stored list and its works, or null if there is none this build can draw. */
export async function readSnapshot(key: string): Promise<CachedSnapshot | null> {
  const lists = await cache.get('searchLists')
  const list = lists[key]
  if (!list) {
    // Not migrated yet — the background's migration runs on update, and a page
    // can open a list before it gets there.
    const entry = (await readLegacy())[key]
    return legacyReadable(entry)
      ? { scrapedAt: entry.scrapedAt, works: worksFromHtml(entry.blurbsHtml), descriptor: entry.descriptor, missing: 0 }
      : null
  }
  if (!readable(list))
    return null
  const ids = unpackOrderedIds(list.ids)
  const [records, deleted] = await Promise.all([readRecords(ids), readDeletedWorks()])
  const { works, missing, stale } = worksFromRecords(ids, records, list.ctx)
  stampDeleted(works, deleted)
  if (stale.length)
    void rewriteStale(stale).catch(err => console.error('[searchView] could not rewrite stored blurbs', err))
  return { scrapedAt: list.scrapedAt, caughtUpAt: list.caughtUpAt, works, descriptor: list.descriptor, missing: missing.length }
}

/**
 * When the stored list was read and last caught up ({@link StoredList.caughtUpAt}),
 * without reading its works. Null when there is none this build can draw.
 */
export async function readCopyCatchUp(key: string): Promise<CopyCatchUp | null> {
  const list = (await cache.get('searchLists'))[key]
  if (list) {
    if (!readable(list))
      return null
    return {
      scrapedAt: list.scrapedAt,
      ...(list.caughtUpAt === undefined ? {} : { caughtUpAt: list.caughtUpAt }),
      ...(list.dated ? { settledThrough: list.dated.through } : {}),
    }
  }
  const entry = (await readLegacy())[key]
  return legacyReadable(entry) ? { scrapedAt: entry.scrapedAt } : null
}

/**
 * Whether the stored list would be trusted were it new ({@link trustedButForAge}):
 * every blurb it names stored, and a read of `wanted`'s listing.
 */
export async function copyTrustedButForAge(key: string, wanted: SnapshotDescriptor): Promise<boolean> {
  const list = (await cache.get('searchLists'))[key]
  if (!list || !readable(list))
    return false
  const index = await readBlurbIndex()
  const missing = unpackOrderedIds(list.ids).filter(id => !index.has(id)).length
  return trustedButForAge({ missing, listUrl: list.descriptor?.listUrl, dateFilter: list.descriptor?.dateFilter }, wanted)
}

/**
 * A stored list's works as parsed data only — no nodes built, no markup read
 * for a work whose parsed half is current. For a caller that wants titles and
 * numbers, like the export job's queue.
 */
export async function readSnapshotData(key: string): Promise<{ scrapedAt: number, descriptor?: SnapshotDescriptor, works: ParsedWork[] } | null> {
  const lists = await cache.get('searchLists')
  const list = lists[key]
  if (!list) {
    const snapshot = await readSnapshot(key)
    return snapshot && { scrapedAt: snapshot.scrapedAt, descriptor: snapshot.descriptor, works: snapshot.works }
  }
  if (!readable(list))
    return null
  return { scrapedAt: list.scrapedAt, descriptor: list.descriptor, works: await readParsed(unpackOrderedIds(list.ids)) }
}

/**
 * Every readable list, newest first — what the options page lists. Metadata
 * only: reading the blurbs of every list the reader has ever opened would cost
 * far more than the one they actually pick.
 */
export async function listSnapshots(): Promise<SnapshotSummary[]> {
  const [lists, legacy, index] = await Promise.all([cache.get('searchLists'), readLegacy(), readBlurbIndex()])
  const out: SnapshotSummary[] = []
  for (const [key, list] of Object.entries(lists)) {
    if (!readable(list))
      continue
    const workIds = unpackOrderedIds(list.ids)
    const settled = copySettled(list.dated)
    out.push({
      key,
      scrapedAt: list.scrapedAt,
      count: workIds.length,
      workIds,
      unstored: workIds.filter(id => !index.has(id)).length,
      descriptor: list.descriptor,
      ...(settled ? { settled } : {}),
    })
  }
  for (const [key, entry] of Object.entries(legacy)) {
    if (key in lists || !legacyReadable(entry))
      continue
    const workIds = [...listedIds({}, { [key]: entry })]
    out.push({ key, scrapedAt: entry.scrapedAt, count: entry.blurbsHtml.length, workIds, unstored: 0, descriptor: entry.descriptor })
  }
  return out.sort((a, b) => b.scrapedAt - a.scrapedAt)
}

/**
 * Every work id any stored list holds, readable or not.
 *
 * The version gate {@link listSnapshots} applies is deliberately *not* applied
 * here, because the question is different. Listing asks "can this build render
 * it"; this asks "does any stored list still hold this work", which is what
 * decides whether its blurb and its cached text are orphans. A list written by a
 * newer build is one the reader kept, and discarding what it holds because this
 * build cannot draw it would be the worst kind of tidying. A tracked list's
 * copy holds every work its list turned up, reviewed or not.
 *
 * `except` leaves one stored list out: what else holds a work it holds.
 */
export async function snapshotWorkIds(except?: string): Promise<Set<string>> {
  const [all, legacy] = await Promise.all([cache.get('searchLists'), readLegacy()])
  const lists = except === undefined ? all : Object.fromEntries(Object.entries(all).filter(([key]) => key !== except))
  return listedIds(lists, legacy)
}

/**
 * How many works a stored list holds, without reading one blurb.
 *
 * The list entry is ids and nothing else, so this is one small read — which is
 * the point: it answers "is there anything here to lose?" for a caller that is
 * about to overwrite the list ({@link file://./refresh.ts}) and must not pay the
 * cost of loading it to find out.
 */
export async function snapshotSize(key: string): Promise<number> {
  const list = (await cache.get('searchLists'))[key]
  if (list && typeof list.ids === 'string')
    return unpackOrderedIds(list.ids).length
  const entry = (await readLegacy())[key]
  return entry?.blurbsHtml?.length ?? 0
}

// ---------------------------------------------------------------------------
// Writing.
// ---------------------------------------------------------------------------

/**
 * Store a list of the given works, in order, as a read of the listing just
 * now, plus how to re-fetch the listing later ({@link SnapshotDescriptor}).
 * Taking works off a stored list is no read, and is {@link takeFromSnapshot}.
 *
 * **Blurbs first, list second**, so a stored list never names a blurb that isn't
 * there: an interrupted write leaves a blurb nothing references, which the
 * orphan discard collects, rather than a list pointing at nothing.
 *
 * Works the store already holds cost nothing to write again, so a read that
 * found what was stored rewrites one small list of ids and nothing else.
 *
 * `scrapedAt` dates the read otherwise than now: a read cut short, whose list
 * still holds works it never reached, is trusted no longer than the copy it
 * was read over. `whole` says the read took in every page of the listing, none
 * failed or cut short: for a tracked list's copy, that settles the days it read
 * ({@link mergeWalk}). `caughtUp` says the read left no gap down to where it
 * meant to stop, which stamps the copy ({@link StoredList.caughtUpAt}); any
 * other write keeps the stamp it was written over, unless `distrust`: a read
 * cut short over a copy that wasn't trusted for more than its age, which then
 * never caught up. `readFrom` is the first day a whole read covered, for one
 * that read back only that far.
 *
 * Resolves to the `scrapedAt` the copy was stored with. A page that shows the
 * read dates it by that, not by a second read of the clock: a later check
 * that the copy is still the one it read over compares the two.
 */
export async function writeSnapshot(key: string, works: Work[], descriptor: SnapshotDescriptor, opts: { scrapedAt?: number, whole?: boolean, caughtUp?: boolean, distrust?: boolean, readFrom?: number } = {}): Promise<number> {
  // A tracked list's copy is read by date, and a whole read merges into it
  // rather than replacing what it has read. Asked first, so nothing waits
  // between reading the stored lists and writing them back.
  const tracked = listsAtCopy((await options.get('trackedLists')).lists, key)
  await storeWorks(works)

  // Read after the blurbs are down, so a list another tab wrote meanwhile is kept.
  // Copied: with nothing stored yet, what comes back is the storage defaults.
  const lists = { ...await cache.get('searchLists') }
  const previous = lists[key]
  const ids = works.map(work => work.workId).filter(Boolean)
  const ctx: { [sid: string]: string } = {}
  for (const work of works) {
    const block = storedContext(work)
    const sid = toShortId(work.workId)
    if (block && sid)
      ctx[sid] = block
  }
  let list: StoredList = {
    v: LIST_VERSION,
    scrapedAt: opts.scrapedAt ?? Date.now(),
    ids: packOrderedIds(ids),
    descriptor,
  }
  if (Object.keys(ctx).length)
    list.ctx = ctx
  const caughtUpAt = opts.distrust && !opts.caughtUp ? 0 : caughtUpAtAfter(previous && readable(previous) ? previous : undefined, !!opts.caughtUp, list.scrapedAt)
  if (caughtUpAt !== undefined)
    list.caughtUpAt = caughtUpAt
  if (tracked.length) {
    const base: StoredList = previous && readable(previous) ? { ...previous, descriptor } : { ...list, ids: '' }
    const rows = works.flatMap((work) => {
      const sid = toShortId(work.workId)
      return sid ? [{ sid, blurbDay: dayOf(work.dateText) ?? Number.NaN }] : []
    })
    // A read between dates is whole only from its first day on, and only with
    // no last day: works updated since would be missing.
    const span = dateFilterSpan(descriptor.dateFilter)
    const from = opts.readFrom === undefined ? span.from : Math.max(span.from ?? opts.readFrom, opts.readFrom)
    const merged = mergeWalk(base, rows, tracked, utcToday(), list.scrapedAt, { whole: !!opts.whole && span.to === null, from })
    list = opts.caughtUp ? { ...merged, caughtUpAt: list.scrapedAt } : merged
  }
  lists[key] = list
  await cache.set({ searchLists: lists })
  await forgetLegacy(key)

  if (previous && typeof previous.ids === 'string')
    await pruneIfWanted(key, unpackOrderedIds(previous.ids), unpackOrderedIds(list.ids), lists)
  return list.scrapedAt
}

/**
 * What tells one write of a stored list from another, cheaply: every write a
 * list gets moves its stamp, its length, or how far it is read by date. A
 * whole comparison would read every work id of every list on every write.
 */
function listSignature(value: unknown): string {
  if (typeof value !== 'object' || value === null)
    return String(value)
  const list = value as Partial<StoredList>
  const dated = list.dated
  return [list.scrapedAt, list.ids?.length, dated?.from, dated?.through, dated?.readAt, dated?.rows.length, dated?.failed?.at].join('|')
}

/**
 * Hear every write to the stored lists, from any page: the keys whose list it
 * changed. Returns the way to stop.
 */
export function onStoredListsChanged(listener: (keys: Set<string>) => void): () => void {
  const storageKey = 'cache.searchLists'
  const handle = (changes: Record<string, { oldValue?: unknown, newValue?: unknown }>, area: string): void => {
    const change = changes[storageKey]
    if (area !== 'local' || !change)
      return
    const before = (change.oldValue ?? {}) as Record<string, unknown>
    const after = (change.newValue ?? {}) as Record<string, unknown>
    const keys = new Set<string>()
    for (const key of new Set([...Object.keys(before), ...Object.keys(after)])) {
      if (listSignature(before[key]) !== listSignature(after[key]))
        keys.add(key)
    }
    if (keys.size)
      listener(keys)
  }
  // A page the extension was reloaded under has no storage to hear.
  if (!isExtensionContextValid())
    return () => {}
  try {
    browser.storage.onChanged.addListener(handle)
  }
  catch (error) {
    if (isContextInvalidatedError(error))
      return () => {}
    throw error
  }
  return () => {
    try {
      browser.storage.onChanged.removeListener(handle)
    }
    catch {}
  }
}

/** Every stored list, as stored, by key. */
export async function readStoredLists(): Promise<{ [key: string]: StoredList }> {
  return cache.get('searchLists')
}

/**
 * Write the list under `key` as `next` makes it from the one stored now, read
 * just before the write so a list another tab wrote meanwhile is kept. Nothing
 * is written when `next` hands back null. The blurbs the list names must be
 * stored already. Hands back the list written, or null.
 */
export async function writeStoredList(key: string, next: (current: StoredList | undefined) => StoredList | null): Promise<StoredList | null> {
  const lists = { ...await cache.get('searchLists') }
  const previous = lists[key]
  const list = next(previous)
  if (!list)
    return null
  lists[key] = list
  await cache.set({ searchLists: lists })
  if (previous && typeof previous.ids === 'string')
    await pruneIfWanted(key, unpackOrderedIds(previous.ids), unpackOrderedIds(list.ids), lists)
  return list
}

/**
 * Take works off a stored list, by work id: the reader took them off its view.
 * That is no read of the listing, so the list goes on saying which read it is
 * — when, from where, and every other work it names, this page's or not
 * ({@link takeFromList}) — and is trusted no more than it was. Nothing is
 * written when nothing is stored under `key`, or it holds none of them.
 */
export async function takeFromSnapshot(key: string, ids: Iterable<string>): Promise<void> {
  const lists = { ...await cache.get('searchLists') }
  const previous = lists[key]
  const next = previous && takeFromList(previous, ids)
  if (!next)
    return
  lists[key] = next
  await cache.set({ searchLists: lists })
  await pruneIfWanted(key, unpackOrderedIds(previous.ids), unpackOrderedIds(next.ids), lists)
}

/**
 * Put works at the front of a stored list, their blurbs stored with them: the
 * reader put them on its listing somewhere other than the listing itself. That
 * is no read of it either, so, as with {@link takeFromSnapshot}, the list goes
 * on saying which read it is ({@link putOnList}).
 *
 * Only a list already stored is added to: one with nothing stored is read
 * whole when it's first opened. Each blurb is stored as any read would store
 * it, so one the list already holds is replaced only where it has changed, and
 * the list itself is only written when it didn't already start with them.
 */
export async function putOnSnapshot(key: string, works: Work[]): Promise<void> {
  const ids = works.map(work => work.workId).filter(Boolean)
  if (!readable((await cache.get('searchLists'))[key]))
    return
  // Blurbs first, list second, as {@link writeSnapshot} writes them.
  await storeWorks(works)
  const lists = { ...await cache.get('searchLists') }
  const previous = lists[key]
  const next = previous && putOnList(previous, ids)
  if (!next)
    return
  lists[key] = next
  await cache.set({ searchLists: lists })
}

/**
 * Forget a stored list.
 *
 * Its blurbs stay unless the reader has asked for blurbs nothing holds to go at
 * once ({@link file://../../common/options.ts}'s `pruneOrphanedBlurbs`); either
 * way a blurb another list holds is untouched. The work text never goes with
 * it: that cache is keyed by work too, and the text is hours of requests to AO3
 * where the blurbs are one scrape. Deleting it is its own action, and the narrow
 * version of that action reads its answer from {@link snapshotWorkIds}.
 */
export async function deleteSnapshot(key: string): Promise<void> {
  const lists = { ...await cache.get('searchLists') }
  const previous = lists[key]
  if (previous) {
    delete lists[key]
    await cache.set({ searchLists: lists })
  }
  await forgetLegacy(key)
  // What the list failed to find goes with the list.
  const misses = { ...await cache.get('searchMisses') }
  if (key in misses) {
    delete misses[key]
    await cache.set({ searchMisses: misses })
  }
  if (previous && typeof previous.ids === 'string')
    await pruneIfWanted(key, unpackOrderedIds(previous.ids), [], lists)
}

/** A stored list taken out of storage whole ({@link detachSnapshot}), so it can be put back as it was. */
export interface DetachedSnapshot {
  key: string
  /** The list exactly as it was stored. */
  list: StoredList
  /** What it failed to find, as `searchMisses` stored it, when it had anything there. */
  misses?: string
}

/**
 * Take a stored list out of storage, with what it failed to find, and hand both
 * back exactly as they were stored: for a change that can still be undone,
 * which {@link restoreSnapshot} puts back.
 *
 * Unlike {@link deleteSnapshot} it prunes nothing, since the list may yet come
 * back and its blurbs must be there for it. {@link pruneDetached} is what lets
 * them go once it won't. Null when nothing is stored under `key`.
 */
export async function detachSnapshot(key: string): Promise<DetachedSnapshot | null> {
  const lists = { ...await cache.get('searchLists') }
  const list = lists[key]
  if (!list)
    return null
  delete lists[key]
  await cache.set({ searchLists: lists })
  const misses = { ...await cache.get('searchMisses') }
  const missed = misses[key]
  if (missed !== undefined) {
    delete misses[key]
    await cache.set({ searchMisses: misses })
  }
  return missed === undefined ? { key, list } : { key, list, misses: missed }
}

/**
 * Put a list {@link detachSnapshot} took out back as it was, misses and all.
 * A list stored under its key since then is newer, and is left as it is: false
 * then, and nothing is put back.
 */
export async function restoreSnapshot(detached: DetachedSnapshot): Promise<boolean> {
  const lists = { ...await cache.get('searchLists') }
  if (detached.key in lists)
    return false
  lists[detached.key] = detached.list
  await cache.set({ searchLists: lists })
  if (detached.misses !== undefined) {
    const misses = { ...await cache.get('searchMisses') }
    misses[detached.key] = detached.misses
    await cache.set({ searchMisses: misses })
  }
  return true
}

/**
 * Let detached lists go for good: their blurbs that nothing else holds now are
 * pruned as {@link deleteSnapshot} prunes a list it deletes, if the reader has
 * asked for that.
 */
export async function pruneDetached(detached: readonly DetachedSnapshot[]): Promise<void> {
  const lists = await cache.get('searchLists')
  for (const { key, list } of detached) {
    if (typeof list.ids === 'string')
      await pruneIfWanted(key, unpackOrderedIds(list.ids), [], lists)
  }
}

/** Discard the blurbs a list write stranded, if the reader has asked for that. */
async function pruneIfWanted(key: string, before: string[], after: string[], lists: { [key: string]: StoredList }): Promise<void> {
  if (!await options.get('pruneOrphanedBlurbs'))
    return
  const others = Object.entries(lists).filter(([other]) => other !== key).map(([, list]) => list)
  const candidates = droppedIds(before, after, others)
  if (!candidates.length)
    return
  const referenced = listedIds(lists, await readLegacy())
  await pruneBlurbs(candidates, referenced)
}

// ---------------------------------------------------------------------------
// Misses.
// ---------------------------------------------------------------------------

/**
 * The work ids a source looked for in its listing and did not find, as of its
 * last scrape that could have found them. See the `searchMisses` cache entry.
 */
export async function readMisses(key: string): Promise<Set<string>> {
  const misses = await cache.get('searchMisses')
  return unpackIds(misses[key] ?? '')
}

/** Replace the recorded misses for `key` — the whole set, not an addition to it. */
export async function writeMisses(key: string, ids: Iterable<string>): Promise<void> {
  const misses = { ...await cache.get('searchMisses') }
  const packed = packIds(ids)
  if (packed === (misses[key] ?? ''))
    return
  if (packed)
    misses[key] = packed
  else
    delete misses[key]
  await cache.set({ searchMisses: misses })
}

/**
 * Rebuild `Work[]` from blurb HTML, mounting fresh nodes in the document — for
 * markup that isn't in the store: a site export's blurbs, and a list stored the
 * old way that hasn't been migrated yet.
 */
export function worksFromHtml(blurbsHtml: string[]): Work[] {
  const template = document.createElement('template')
  const works: Work[] = []
  blurbsHtml.forEach((html) => {
    template.innerHTML = html
    const li = template.content.firstElementChild
    if (li instanceof HTMLLIElement) {
      // Stripped on the way in as well as on the way out: markup stored before
      // the write side did so still carries the decorations of every time it was
      // written, and would go on drawing them twice until it was next refreshed.
      pristineBlurb(li, { inPlace: true })
      document.adoptNode(li)
      works.push(parseWork(li, works.length))
    }
  })
  return works
}
