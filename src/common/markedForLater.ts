import type { DeletedWork } from './deletedWorks.ts'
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
  none: 'the request has to come from an AO3 page — open AO3 in a tab and try again',
  silent: 'your AO3 tabs did not answer — reload one and try again',
} as const

/**
 * Why a request to take a work off Marked for Later failed when the fault is
 * AO3's rather than the request's: it answered with a server error, or nothing
 * answered at all.
 */
export const ARCHIVE_UNAVAILABLE = 'AO3 is down or could not be reached — try again once it is back'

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

/**
 * How a work comes off the reader's Marked for Later list on AO3: marked read,
 * as AO3's own Mark as Read button does it; or, for a work AO3 deleted, which
 * has no page left to mark, by deleting the history entry that stands for it,
 * as the list's own Delete from History button does it. A deleted work whose
 * entry isn't known comes off this device's copy alone, since nothing on AO3
 * names it.
 */
export type ListRemoval
  = | { workId: string, how: 'mark' }
    | { workId: string, how: 'forget', readingId: string }
    | { workId: string, how: 'local' }

/** How `workId` comes off the list, from its record as deleted, if AO3 deleted it ({@link ListRemoval}). */
export function listRemoval(workId: string, deleted: DeletedWork | undefined): ListRemoval {
  if (!deleted)
    return { workId, how: 'mark' }
  return deleted.reading && /^\d+$/.test(deleted.reading)
    ? { workId, how: 'forget', readingId: deleted.reading }
    : { workId, how: 'local' }
}

/**
 * What Retry Failed Removals takes off: every work on the stored list,
 * `listed`, that carries a read mark, in the list's order. Such a work should
 * have left the list as it was marked; one still on it is a request that
 * failed, or one counted as made that wasn't, however it came about.
 */
export function planRetryRemovals(listed: readonly string[], read: ReadonlySet<string>, deleted: ReadonlyMap<string, DeletedWork>): ListRemoval[] {
  return listed.filter(id => read.has(id)).map(id => listRemoval(id, deleted.get(id)))
}

/** Why Retry Failed Removals can't run: this device doesn't know whose list it is. */
export const NO_READER = 'sign in to AO3 in this browser and open any AO3 page, so the extension knows whose list to fix'

/** A form AO3's own buttons post: where to, and the method `_method` tunnels through the POST. */
export interface ArchiveForm {
  path: string
  method: 'patch' | 'delete'
}

/** AO3's Mark for Later (`save`) or Mark as Read form for a work. */
export function markForm(workId: string, save: boolean): ArchiveForm {
  return { path: `/works/${workId}/${save ? 'mark_for_later' : 'mark_as_read'}`, method: 'patch' }
}

/** The form that takes a work off `userId`'s list ({@link ListRemoval}); null for one AO3 isn't asked about. */
export function removalForm(removal: ListRemoval, userId: string): ArchiveForm | null {
  if (removal.how === 'mark')
    return markForm(removal.workId, false)
  if (removal.how === 'forget')
    return { path: `/users/${encodeURIComponent(userId)}/readings/${removal.readingId}`, method: 'delete' }
  return null
}

/** Why an AO3 tab wouldn't post a form for the options page: it is none of the list's own. */
export const NOT_A_LIST_FORM = 'only the forms that put a work on Marked for Later or take it off are sent from an AO3 tab'

/**
 * Whether `form` is one that puts a work on Marked for Later or takes it off,
 * and nothing else: what an AO3 tab will post when the options page asks.
 */
export function isListForm(form: unknown): form is ArchiveForm {
  if (!form || typeof form !== 'object')
    return false
  const { path, method } = form as Partial<ArchiveForm>
  if (typeof path !== 'string')
    return false
  if (method === 'patch')
    return /^\/works\/\d+\/(?:mark_for_later|mark_as_read)$/.test(path)
  if (method === 'delete')
    return /^\/users\/[^/?#]+\/readings\/\d+$/.test(path)
  return false
}
