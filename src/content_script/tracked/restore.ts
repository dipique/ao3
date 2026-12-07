import type { Options } from '#common'
import type { OpenOptions } from '#content_script/searchView/host.tsx'

import { savedListsOf } from '#common'

import { pendingRestore, restoreDone } from './refining.ts'
import { filterStateOf } from './viewFilter.ts'

/**
 * Put a saved list's view filter back on screen, for a tab that has just
 * arrived on the list's own page by its refining link — the step that lets the
 * reader refine a custom search where they left it, instead of from a blank
 * view. Each search view of a saved list's kind (an uncommon tag's works, a
 * series, a works search, a filtered listing) calls this from `ready()` when it
 * has no view of its own to reopen and no open URL to answer
 * ({@link file://../lists/openLink.ts}). The list may be tracked or not, and
 * the reader may have *Tracked lists* switched on or off, and its kind's page
 * button too: refining belongs to saved lists.
 *
 * `open` opens the unit's view with the options it is given.
 *
 * **Once, on arrival.** The tab's mark says the filter still has to go back
 * ({@link pendingRestore}); this clears that as soon as its open has settled, so
 * no later run of the page puts the filter back over whatever the reader has
 * done with it since. An options change draws the view again as the reader left
 * it, not as the list has it.
 *
 * **But not too soon.** The first visit to a list's page can itself write to the
 * options — filling in what the list is, a tag's category say — and so re-run the
 * page straight away. A view already on screen by then is drawn again with the
 * filter it has, and one still loading carries on. One the re-run overtakes
 * before it has opened anything is opened again by the re-run calling this
 * again; so the mark is left alone while a newer call has taken over, and that
 * call finishes the job, and clears it.
 *
 * A list with no view filter has nothing to put back; the mark is cleared and
 * the page left as the archive drew it.
 */
/** How many calls of {@link restoreListFilter} have been made, to tell the latest. */
let arrivals = 0

export async function restoreListFilter(options: Pick<Options, 'trackedLists' | 'savedLists'>, open: (opts: OpenOptions) => Promise<void>): Promise<void> {
  const list = pendingRestore(savedListsOf({ tracked: options.trackedLists, saved: options.savedLists }).map(one => one.list))
  if (!list)
    return
  const seed = filterStateOf(list.filter)
  const mine = ++arrivals
  if (seed)
    await open({ seed })
  // Opened, failed or cancelled, the arrival is over — unless a re-run has
  // called this again, and will be back when it's done.
  if (arrivals === mine)
    restoreDone(list.id)
}
