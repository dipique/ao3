import type { Work } from '#content_script/blurb.js'

import { dayOf, readingFacts } from '#common'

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
