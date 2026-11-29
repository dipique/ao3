import type { MarkConfig, MarkId } from './workMarks.ts'

import { markGroup, READ_MARK } from './workMarks.ts'

/**
 * What one write of the Marked for Later index changed, work by work: `true`
 * for a work that came onto it, `false` for one that went off. A tab reading
 * another tab's write learns from this which of the works it shows were saved
 * or cleared there.
 */
export function savedIndexChanges(before: ReadonlySet<string>, after: ReadonlySet<string>): Map<string, boolean> {
  const changes = new Map<string, boolean>()
  for (const id of after) {
    if (!before.has(id))
      changes.set(id, true)
  }
  for (const id of before) {
    if (!after.has(id))
      changes.set(id, false)
  }
  return changes
}

/**
 * Whether the Marked for Later index says for certain whether a work is saved:
 * whether it is on the list *and* whether it isn't, with no page of the work
 * fetched to ask. It does while the list it was written from caught up within
 * `intervalMs` (the reader's "Reload your own lists" interval, the same trust
 * the list's own view gives its copy). Saves and removals made in this browser
 * since go into it as they're made; one made elsewhere waits for the list's
 * next read. Otherwise a work on it is only probably saved, and one off it
 * unknown.
 */
export function savedIndexAnswers(caughtUpAt: number | undefined, intervalMs: number, now: number): boolean {
  if (!caughtUpAt)
    return false
  const age = now - caughtUpAt
  return age >= 0 && age < intervalMs
}

/**
 * Why a request to take a work off Marked for Later couldn't be made from an
 * AO3 tab, for a reader to act on: there was no AO3 page to make it from, or
 * none of them answered.
 */
export const NO_ARCHIVE_TAB = {
  none: 'the request has to come from an AO3 page — open AO3 in a tab and import this file again',
  silent: 'your AO3 tabs did not answer — reload one and import this file again',
} as const

/**
 * Why a request to take a work off Marked for Later failed when the fault is
 * AO3's rather than the request's: it answered with a server error, or nothing
 * answered at all.
 */
export const ARCHIVE_UNAVAILABLE = 'AO3 is down or could not be reached — your next import once it is back will send it'

/**
 * Whether Works already Marked for Later applies to the AO3 page at `pathname`:
 * every listing but the reader's readings pages, History and Marked for Later
 * both, where a work being on the list is what the page is there to show.
 */
export function hidesMarkedForLaterOn(pathname: string): boolean {
  return !/^\/users\/[^/]+\/readings\/?$/.test(pathname)
}

/**
 * Whether a work's title offers the one-click Mark for later: it isn't on the
 * list, and the reader isn't done with it. Every mark in the read group counts,
 * the progress marks included — an ongoing work is kept on the list by the mark
 * itself, so offering to put it there would only be noise.
 */
export function offersMarkForLater(marks: Record<MarkId, MarkConfig>, carries: (markId: MarkId) => boolean, saved: boolean): boolean {
  return !saved && !markGroup(marks, READ_MARK).some(carries)
}
