import type { Options, SnapshotDescriptor, TrackedListsOption, TrackedReviewCache } from '#common'
import type { Work } from '#content_script/blurb.js'
import type { ReviewWindow } from '#content_script/tracked/reviewWindow.ts'

import { cache, createLogger, fromShortId, getArchiveLink, markedWorkIds, packIds, readWorkIds, REVIEW_SOURCE_ID, reviewBasis, toShortId, unpackIds, utcToday, worksToReview } from '#common'
import { loadMarkedForLaterIndex, markedForLaterIds } from '#content_script/markedForLaterIndex.js'
import { pruneBlurbs } from '#content_script/searchView/blurbStore.ts'
import { snapshotWorkIds, writeSnapshot } from '#content_script/searchView/cache.ts'
import { computeWindow } from '#content_script/tracked/reviewWindow.ts'

const log = createLogger('reviewWindow')

/**
 * Writing the review's window down: its facts as the `trackedReview` cache
 * entry, and its works as the stored list under {@link REVIEW_KEY}. The review
 * on AO3 does this as it opens and as the copies land under it; Pre-load does
 * it from the options page as each tracked list is read, so This review counts
 * what the next review will open on.
 */

/**
 * The stored window's key. One list, not one per reader: a review is computed
 * from the reader's own options and records, and the readings page it opens on
 * has already refused anyone else's.
 */
export const REVIEW_KEY = REVIEW_SOURCE_ID

/** The review's own link, which opens it straight away: another spelling of its open URL. */
export const REVIEW_HASH = '#ao3e-tracked'

/** Work ids the reader has already dealt with, and whether the saved-work half is real. */
export interface ReviewedSet {
  ids: Set<string>
  /**
   * Whether the Marked for Later index has ever been filled on this browser. It
   * is a local cache of the last visit to that page, so on a browser that has
   * never opened it only the read half of "already dealt with" applies — and the
   * toolbar says so rather than quietly showing more.
   */
  savedKnown: boolean
}

/**
 * Everything that counts as reviewed already: the works the reader has marked
 * read (the `read` mark and every verdict aliasing it) and the works on their
 * Marked for Later list.
 *
 * Both are the reader having dealt with a work — one says they finished it, the
 * other that they chose it — so neither belongs in a stream of things they have
 * yet to look at.
 */
export async function takeReviewed(userId: string, opts: Pick<Options, 'workMarks'>): Promise<ReviewedSet> {
  const ids = new Set(readWorkIds(opts.workMarks))
  let savedKnown = false
  try {
    const entry = await cache.get('markedForLater')
    savedKnown = entry.updatedAt > 0 && entry.userId === userId.toLowerCase()
    for (const id of await loadMarkedForLaterIndex(userId))
      ids.add(id)
  }
  catch {
    // An unreadable index means the saved half is simply unknown, which is the
    // harmless direction to be wrong in: a work that should have been skipped
    // turns up in the review.
  }
  return { ids, savedKnown }
}

/**
 * Where This review lives, which its Start Review on the options page opens it
 * on when the reader's account isn't known there. A review is computed from
 * several queries at once, so there is no listing address to give it — the page
 * the review itself opens on is the honest answer.
 */
export function reviewDescriptor(userId: string): SnapshotDescriptor {
  return {
    sourceId: REVIEW_SOURCE_ID,
    label: 'Tracked review',
    listUrl: getArchiveLink(`/users/${encodeURIComponent(userId)}/readings${REVIEW_HASH}`),
  }
}

/**
 * Write a computed window's facts down over `previous`, the works the window
 * before it held — and this one doesn't — retired. Resolves to the facts
 * written and the ids whose blurbs were discarded.
 */
export async function writeWindowFacts(next: ReviewWindow, previous: TrackedReviewCache | null, option: TrackedListsOption, opts: Pick<Options, 'workMarks'>): Promise<{ facts: TrackedReviewCache, pruned: string[] }> {
  const { window } = next
  const sources: { [sid: string]: string } = {}
  const shown = new Set(next.works.map(work => toShortId(work.workId)))
  for (const work of window.works) {
    if (shown.has(work.sid))
      sources[work.sid] = work.lists.join(',')
  }
  const days: { [day: string]: number } = {}
  for (const [day, count] of window.days)
    days[String(day)] = count

  const { waiting, pruned } = await retire(previous, sources, opts)
  const facts: TrackedReviewCache = {
    start: window.start,
    end: window.end,
    computedAt: Date.now(),
    ...reviewBasis(option),
    sources,
    days,
    failed: window.failed,
    pending: window.pending,
    retired: packIds(waiting),
  }
  await cache.set({ trackedReview: facts })
  return { facts, pruned }
}

/**
 * Compute the window the copies make now and write it down whole — facts and
 * works — as a review opened afresh would. For a page with no review open: one
 * with the review open keeps its own window in step as the copies land.
 */
export async function gatherReview(all: Options, userId: string): Promise<void> {
  const option = all.trackedLists
  const reviewed = await takeReviewed(userId, all)
  const previous = await cache.get('trackedReview').catch(() => null)
  const next = await computeWindow({ option, options: all, reviewed: reviewed.ids, works: new Map<string, Work>() })
  await writeWindowFacts(next, previous, option, all)
  await writeSnapshot(REVIEW_KEY, next.works, reviewDescriptor(userId), { caughtUp: true })
}

/**
 * How many works are waiting to be reviewed: those the review counts, on every
 * day from its start through yesterday that the copies have been read for,
 * however many ranges that makes. Null while no tracked list's copy has been
 * read by date, so nothing is known yet.
 */
export async function countToReview(all: Options, userId: string): Promise<number | null> {
  const today = utcToday()
  const reviewed = await takeReviewed(userId, all)
  const { window, records } = await computeWindow({ option: all.trackedLists, options: all, reviewed: reviewed.ids, endOverride: today - 1, works: new Map<string, Work>() })
  return records.size ? worksToReview(window, today) : null
}

/**
 * Discard the blurbs the outgoing window leaves behind, and hand back the ids
 * that have to wait, and those discarded.
 *
 * A reviewed window is disposable by construction — forty-odd blurbs the
 * reader has been through, that no list will name again — and a reader who
 * clears one a day would otherwise pile up a hundred megabytes of them in a
 * year, unnoticed, because there is no quota to bump into. So this runs
 * whatever the reader's orphan setting says, which governs the lists they
 * chose to keep rather than a window that exists to be thrown away.
 *
 * Three kinds of work are kept even so: one a stored list still holds — a
 * tracked list's copy keeps its reviewed works, and lets them go when it is
 * reset — one carrying a mark, and one saved for later. The read list rebuilds a work from a stored blurb
 * rather than fetching its page, so a work marked during a review is exactly
 * the one worth keeping.
 */
async function retire(previous: TrackedReviewCache | null, incoming: { [sid: string]: string }, opts: Pick<Options, 'workMarks'>): Promise<{ waiting: Set<string>, pruned: string[] }> {
  const waiting = unpackIds(previous?.retired ?? '')
  for (const sid of Object.keys(previous?.sources ?? {})) {
    if (sid in incoming)
      continue
    const id = fromShortId(sid)
    if (id)
      waiting.add(id)
  }
  const spared = keptWorkIds(opts)
  for (const id of [...waiting]) {
    if (spared.has(id))
      waiting.delete(id)
  }
  if (!waiting.size)
    return { waiting, pruned: [] }

  try {
    const referenced = await snapshotWorkIds()
    const plan = await pruneBlurbs([...waiting], referenced)
    for (const id of plan.ids)
      waiting.delete(id)
    // A work another stored list holds is that list's to keep: a tracked
    // list's copy keeps its reviewed works, and lets them go only when it is
    // reset. The window's own stored list holds its works only until it is
    // written again.
    for (const id of await snapshotWorkIds(REVIEW_KEY))
      waiting.delete(id)
    return { waiting, pruned: plan.ids }
  }
  catch (err) {
    // Nothing was lost: the ids stay in `retired` and the next window tries
    // again.
    log.error('Could not discard the blurbs a reviewed window left behind', err)
    return { waiting, pruned: [] }
  }
}

/** Every work id any mark holds — the works a retired blurb is kept for. */
function keptWorkIds(opts: Pick<Options, 'workMarks'>): Set<string> {
  const kept = markedWorkIds(opts.workMarks.marks)
  // The saved-work index as it stands, not as it stood when the review opened:
  // a work the reader saved for later *during* the review is exactly the one
  // whose blurb is worth the bytes. Null when nothing has read the index on this
  // browser, which is not the same as nothing being saved.
  for (const id of markedForLaterIds() ?? [])
    kept.add(id)
  return kept
}
