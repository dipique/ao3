import { utcToday } from '../../common/trackedLists.ts'
import { mergeRefresh } from './partials.ts'

/**
 * How far back an automatic refresh of a stored copy has to read, for a
 * listing that runs newest first by a day of its own — a readings page runs
 * from the work last visited. A copy *caught up* when a read took in its
 * listing from the top down to everything that had changed since the read
 * before: a whole read does, and so does one that reached back to that.
 * Everything since is at the top of the listing, so the next automatic read
 * stops at the day before then ({@link catchUpDay}), and is merged into what is
 * stored ({@link mergeCaughtUp}).
 *
 * Pure, so it loads under a plain `node --test`.
 */

/** A stored copy, as far as catching up asks about it. */
export interface CopyCatchUp {
  /** When a read last wrote it. */
  scrapedAt: number
  /** When it last caught up; 0 for never, absent on a copy stored before this was kept. */
  caughtUpAt?: number
  /** A tracked copy's: the last day it is settled through by date. */
  settledThrough?: number
}

/**
 * When the copy last caught up: 0 for never. A copy stored before the stamp
 * was kept is taken as caught up when it was read, which is what every read
 * that wrote such a copy at the time it was made had done.
 */
export function caughtUpTime(copy: CopyCatchUp): number {
  return copy.caughtUpAt ?? copy.scrapedAt
}

/**
 * The day an automatic refresh reads back to: the day before the copy last
 * caught up, so a work visited across the archive's day boundary from ours
 * isn't missed. Null when it never has, and the whole listing is to be read.
 * A tracked copy reads back to the last day it is settled through by date,
 * which says how far it is complete better than when it was written.
 */
export function catchUpDay(copy: CopyCatchUp): number | null {
  if (copy.settledThrough !== undefined)
    return copy.settledThrough
  const at = caughtUpTime(copy)
  return at > 0 ? utcToday(at) - 1 : null
}

/**
 * The stamp a copy carries after a write read at `scrapedAt`: that read, if it
 * caught up; otherwise the stamp of the copy it was written over, and for a
 * first copy, never.
 */
export function caughtUpAtAfter(previous: { caughtUpAt?: number } | undefined, caughtUp: boolean, scrapedAt: number): number | undefined {
  if (caughtUp)
    return scrapedAt
  return previous ? previous.caughtUpAt : 0
}

/** Whether a page holds a work dated before `day`: the last page an automatic refresh wants. */
export function reachesBefore<W>(works: readonly W[], day: number, dayOf: (work: W) => number | null): boolean {
  return works.some((work) => {
    const at = dayOf(work)
    return at !== null && at < day
  })
}

/**
 * Whether every work on a page is dated before `day`: the last page wanted of
 * a listing whose dates only roughly follow its order. A listing sorted by date
 * updated shows each work's latest chapter date, which its author can set, so
 * one work dated before the day says nothing about the works after it.
 */
export function allBefore<W>(works: readonly W[], day: number, dayOf: (work: W) => number | null): boolean {
  return works.length > 0 && works.every((work) => {
    const at = dayOf(work)
    return at !== null && at < day
  })
}

/**
 * A read that reached back to `day`, over the stored works: the pages read,
 * then every stored work they lack that was dated before the day. A stored
 * work dated on the day or since would have been on those pages were it still
 * listed — its day only moves later — so one they lack has left the listing.
 * A stored work on no known day is kept.
 */
export function mergeCaughtUp<W extends { workId: string }>(fresh: readonly W[], stored: readonly W[], day: number, dayOf: (work: W) => number | null): W[] {
  const read = new Set(fresh.map(work => work.workId).filter(Boolean))
  const kept = stored.filter((work) => {
    if (read.has(work.workId))
      return false
    const at = dayOf(work)
    return at === null || at < day
  })
  return mergeRefresh(fresh, kept)
}
