import type { Work } from '#content_script/blurb.js'

import { dayOf, readingFacts } from '#common'

import type { NewestFirst } from './host.tsx'

import { storedContext } from './blurbStore.ts'
import { readingBlockHtml } from './pristine.ts'

/**
 * The day a readings page says a work was last visited — the day Marked for
 * Later and History run newest first by — from the block its list keeps for
 * it, or the one still on a blurb just read. A "Deleted work" entry says it of
 * itself. Null when nothing does.
 */
export function visitedDay(work: Work): number | null {
  const visited = work.deletedEntry
    ? work.deletedEntry.visited
    : readingFacts(storedContext(work) ?? readingBlockHtml(work.el)).visited
  return visited ? dayOf(visited) : null
}

/** A readings page: from the work last visited, which is the order itself. */
export const BY_LAST_VISIT: NewestFirst = { day: visitedDay, exact: true }

/**
 * A listing sorted by date updated, newest first: by the date each blurb
 * shows, which is its latest chapter's and only roughly the archive's order.
 */
export const BY_DATE_UPDATED: NewestFirst = { day: work => dayOf(work.dateText), exact: false }
