import type { SnapshotDescriptor } from '#common'
import type { Work } from '#content_script/blurb.js'

import { withDateFilter, withoutDateBounds, withPage } from '#common'
import { PATIENCE, WAIT_BUDGET } from '#content_script/archiveFetch.js'

import type { Recovered } from './workPageBlurb.tsx'

import { readCopyCatchUp, readSnapshot, snapshotSize, writeSnapshot } from './cache.ts'
import { isDeletedEntry, keepDeletedWorks } from './deletedWorks.ts'
import { trustedButForAge } from './freshness.ts'
import { mergeRefresh } from './partials.ts'
import { isCopyBegunOver } from './readDate.ts'
import { detectPageCount, detectResultCount, fetchPageDoc, landedBeforeAbort, MAX_SCANNED_PAGES, scrapeListing } from './scrape.ts'

/**
 * Re-scrape a stored listing from outside the page it came from — the options
 * page, driving the site export.
 *
 * Everything the live path gets from its document, this gets from the snapshot's
 * {@link SnapshotDescriptor} instead: the URL from `listUrl`, the page count
 * from a fetched page 1 rather than the pagination on screen.
 *
 * **Import discipline.** This module deliberately imports only `scrape.ts`,
 * `cache.ts`, `deletedWorks.ts`, `partials.ts`, `freshness.ts` and `blurb.ts`, never `host.tsx` — the host pulls in `decorate.ts`,
 * and with it very nearly every Unit, which is a great deal of content script to
 * drag into the options bundle for a function that only fetches and stores.
 *
 * The fetches carry the reader's AO3 session even though the options page is an
 * extension origin: both browsers treat a request to a host in
 * `host_permissions` as privileged rather than cross-site, so `SameSite=Lax`
 * cookies ride along (measured). Nothing here needs an AO3 tab open.
 */

/** Works per listing page, as {@link file://./host.tsx}'s budget assumes. */
const WORKS_PER_PAGE = 20

export interface RefreshOptions {
  /** Snapshot to rewrite — the same key the search view stores under. */
  cacheKey: string
  descriptor: SnapshotDescriptor
  /**
   * The date filter to read the listing under, as a query: a tracked list's,
   * from the day it is tracked from (`copyDateFilterAt`). The descriptor's
   * `listUrl` is read with its own date bounds taken off and these put on, and
   * the copy is written with them as its `dateFilter`. Absent, `listUrl` is read
   * as it is, and the copy written with none.
   */
  dateFilter?: string | null
  /**
   * Ceiling on works kept, i.e. `options.searchMaxResults`. A listing with more
   * is loaded up to the ceiling and reported as {@link RefreshResult.truncated};
   * AO3 will happily serve a text search half a million works deep.
   */
  limit: number
  onProgress?: (done: number, total: number) => void
  signal?: AbortSignal
  /**
   * Persist whatever else the source keeps in step with its snapshot, mirroring
   * `SearchSource.onPersist` on the live path (a Marked for Later refresh, for
   * instance, is the only thing that can bring the saved-work id index up to
   * date). Left to the caller: which side-tables a listing owns is a property of
   * the source, and this module only knows the descriptor. `caughtUp`: the
   * works are the whole listing as of now, read with no gap.
   */
  onPersist?: (works: Work[], opts: { caughtUp: boolean }) => Promise<void>
  /**
   * Which of the listing's works the stored list actually holds, mirroring
   * `SearchSource.select` on the live path.
   *
   * A list whose works are *chosen from* its listing rather than being it — the
   * read list, which reads the reader's AO3 history looking for the works they
   * have marked — would otherwise be refreshed into the listing itself, and the
   * next export would be their whole browsing history. Left to the caller for the
   * same reason {@link onPersist} is: which listings are like that is a property
   * of the source, and this module only knows the descriptor.
   */
  select?: (works: Work[]) => Work[]
  /** Whether the scrape may stop early, given the ids seen — see `ScrapeOptions`. */
  satisfied?: (ids: ReadonlySet<string>) => boolean
  /**
   * Fetch the works the list should hold that the listing didn't turn up,
   * mirroring `SearchSource.recover` on the live path.
   */
  recover?: (works: Work[], signal?: AbortSignal) => Promise<Recovered>
  /**
   * This listing is only visible to the reader's own account, so a signed-out
   * scrape of it is not a shorter list — it is a different page entirely, and
   * writing what it holds would replace the list with nothing.
   *
   * Set by the caller, because which listings are private is a property of the
   * source and this module only knows the descriptor. A public listing leaves it
   * off: a signed-out scrape of one is perfectly good, minus restricted works.
   */
  requireLogin?: boolean
}

export interface RefreshResult {
  works: Work[]
  /** Pages actually fetched (a page that kept failing is skipped, not fatal). */
  loadedPages: number
  /** Pages requested under the ceiling. */
  fetchedPages: number
  /** Pages the listing really has. */
  totalPages: number
  /** The ceiling cut the listing short. */
  truncated: boolean
  /**
   * AO3 stopped answering while `recover` was fetching works one by one. What
   * it did fetch is stored, and the works it didn't reach kept their stored
   * copies; they'll be tried again.
   */
  recoveryBlocked: boolean
  /**
   * AO3 kept refusing, so the scrape came back short and the stored list was
   * **not replaced**: what it did read went in front of the stored works, none
   * taken off, dated as the copy it was read over ({@link keepLanded}). A
   * partial listing saved over a complete one would lose works on the strength
   * of a bad few minutes, and take the ids of whatever side table the source
   * keeps with them. The caller should stop and resume later rather than treat
   * this as the new list.
   */
  blocked: boolean
  /**
   * Page 1 came back with `body.logged-in`. False means AO3 served the signed-out
   * view, and what was scraped is at best partial: no restricted works, no
   * private listing at all. The caller reports it; for a public listing the
   * snapshot is still written, because a signed-out scrape of one is perfectly
   * good. For a private one see {@link RefreshOptions.requireLogin}.
   */
  loggedIn: boolean
  /**
   * Whether the stored list was actually replaced. The works came back either
   * way — the caller can still show them — but a false here means what is in
   * storage is still the old list, so anything planned against it (an export
   * queue, a side table) is still valid.
   */
  written: boolean
  /** Why {@link written} is false. */
  notWritten?: NotWritten
}

/**
 * Why a refresh declined to store what it scraped.
 *
 * - `blocked` — AO3 kept refusing; see {@link RefreshResult.blocked}.
 * - `logged-out` — a private listing ({@link RefreshOptions.requireLogin})
 *   fetched without a session. What came back is somebody else's view of that
 *   URL, usually empty.
 * - `emptied` — the *listing* turned up no blurbs at all, and nothing else
 *   rescued any, where the stored list has works. That is a 200 with nothing in
 *   it: a Cloudflare-cached signed-out copy, a listing AO3 briefly served wrong,
 *   a selector that stopped matching. None of them are "the reader's list is
 *   empty now", and all of them would take the blurbs and the cached text of
 *   every work down with them.
 *
 *   Read off the listing rather than off the finished list on purpose: a list
 *   that *selects* from its listing (the read list) can legitimately come out
 *   empty — the reader unmarked everything — while the listing itself was
 *   fetched perfectly well, and that case must still be stored.
 *
 *   What this can't tell apart is a listing AO3 served empty because the reader
 *   really did empty it. Distinguishing the two needs the scrape to report
 *   whether the results container was on the page at all, which it doesn't yet;
 *   until then this errs towards keeping a list, since a list kept by mistake is
 *   one the reader can delete and a list emptied by mistake is gone.
 *
 *   A read under a {@link RefreshOptions.dateFilter} whose page 1 counts no
 *   works at all (`0 Works`, or a search's "No results found") is told apart, and stored: nothing
 *   updated since a tracked list's day is an everyday answer, and the count is
 *   the archive saying so, where a broken page has none.
 */
export type NotWritten = 'blocked' | 'logged-out' | 'emptied'

/**
 * Put what a read cut short had landed in front of the stored works, taking
 * none off, dated as the copy it was read over and no more caught up than it
 * was: the next read still reads the listing again. Not over a copy another
 * read has written since this one `began`; with no copy, it is a first one
 * that never caught up.
 */
async function keepLanded(opts: {
  cacheKey: string
  descriptor: SnapshotDescriptor
  landed: Work[]
  began: number | undefined
  select?: (works: Work[]) => Work[]
  ceiling: number
  onPersist?: RefreshOptions['onPersist']
}): Promise<void> {
  const { cacheKey, descriptor, landed, began, select, ceiling, onPersist } = opts
  const previous = await readSnapshot(cacheKey)
  if (!isCopyBegunOver(began, previous))
    return
  const carried = previous?.works ?? []
  const listed = landed.filter(work => !isDeletedEntry(work))
  const works = mergeRefresh(select ? select(listed) : listed, select ? select(carried) : carried)
  if (works.length > ceiling)
    works.length = ceiling
  if (!works.length)
    return
  works.forEach((work, index) => {
    work.markedOrder = index
  })
  // A copy distrusted for more than its age is no more trusted for this.
  const distrust = !previous || !trustedButForAge({ missing: previous.missing, listUrl: previous.descriptor?.listUrl, dateFilter: previous.descriptor?.dateFilter }, descriptor)
  await writeSnapshot(cacheKey, works, descriptor, { scrapedAt: previous?.scrapedAt, distrust })
  await onPersist?.(mergeRefresh(landed, carried), { caughtUp: false })
}

/**
 * Fetch the listing named by `descriptor` and rewrite its snapshot.
 *
 * Throws if page 1 can't be fetched at all — without it there is no page count
 * and no way to tell an empty listing from a broken one. Individual later pages
 * that fail are skipped, and show up as `loadedPages < fetchedPages`.
 */
export async function refreshSnapshot(opts: RefreshOptions): Promise<RefreshResult> {
  const { cacheKey, descriptor, limit, onProgress, signal, onPersist, select, satisfied, recover, dateFilter } = opts
  const listUrl = dateFilter ? withDateFilter(withoutDateBounds(descriptor.listUrl), dateFilter) : descriptor.listUrl
  // The copy says which read it is: the whole listing's, whatever date filter
  // it was last read under, or the one this read was under.
  const { dateFilter: _lastRead, ...whole } = descriptor
  const written = dateFilter ? { ...whole, listUrl: withoutDateBounds(whole.listUrl), dateFilter } : whole
  const began = (await readCopyCatchUp(cacheKey))?.scrapedAt

  // This is the job's refresh, run from the options page with nobody watching —
  // so it waits a rate limit out rather than failing back to a reader who isn't
  // there. The same scrape from a live AO3 page keeps the impatient default.
  const firstPageDoc = await fetchPageDoc(withPage(listUrl, 1), signal, PATIENCE.bulk)
  const countsNone = !!dateFilter && detectResultCount(firstPageDoc) === 0
  const loggedIn = firstPageDoc.body?.classList.contains('logged-in') ?? false
  const totalPages = Math.max(1, detectPageCount(firstPageDoc))

  // A ceiling under one page would fetch nothing at all; one page is the floor.
  const ceiling = Math.max(WORKS_PER_PAGE, Math.floor(limit) || WORKS_PER_PAGE)
  // A selected list is searching a haystack: its ceiling bounds what comes out,
  // so the listing gets read as far as `satisfied` or the page cap allows.
  const fetchedPages = select
    ? Math.min(totalPages, MAX_SCANNED_PAGES)
    : Math.min(totalPages, Math.ceil(ceiling / WORKS_PER_PAGE))

  const keep = (landed: Work[]): Promise<void> => keepLanded({ cacheKey, descriptor: written, landed, began, select, ceiling, onPersist })
  const read = await scrapeListing({
    pageCount: fetchedPages,
    pageUrl: page => withPage(listUrl, page),
    blurbSelector: descriptor.blurbSelector,
    firstPageDoc,
    onProgress,
    signal,
    patience: PATIENCE.bulk,
    satisfied,
    // Nobody is watching this one, so it waits a rate limit out rather than
    // handing back a listing with holes in it.
    waitBudget: WAIT_BUDGET.bulk,
  }).catch(async (err) => {
    // Stopped on the way: what it had read is kept, then the stop goes on.
    const landed = landedBeforeAbort(err)
    if (landed && (loggedIn || !opts.requireLogin))
      await keep(landed)
    throw err
  })
  const { works: scraped, loadedPages, blocked } = read

  const listed = scraped.filter(work => !isDeletedEntry(work))
  let works = select ? select(listed) : listed
  let recoveryBlocked = false
  if (recover && !blocked) {
    const recovered = await recover(works, signal)
    works = [...works, ...recovered.works]
    recoveryBlocked = recovered.blocked
    // Same as the live path: a work this didn't reach keeps its stored copy.
    if (recoveryBlocked) {
      const have = new Set(works.map(work => work.workId))
      const previous = await readSnapshot(cacheKey)
      const carried = previous?.works ?? []
      works.push(...(select ? select(carried) : carried).filter(work => !have.has(work.workId)))
    }
    works.forEach((work, index) => {
      work.markedOrder = index
    })
  }
  // The pages fetched can hold more than the ceiling; the hard trim keeps it exact.
  if (works.length > ceiling)
    works.length = ceiling
  // Works AO3 deleted stay on the list, where they stood.
  if (!blocked) {
    works = await keepDeletedWorks({
      listUrl,
      works,
      listing: scraped,
      held: async () => (await readSnapshot(cacheKey))?.works ?? [],
      keep: work => !select || select([work]).length > 0,
    })
  }

  // Three ways what we have is not the list, and so does not become the stored
  // one (see `NotWritten`). Checked before the write rather than reported after
  // it, because the write is what there is no undo for: it replaces the list,
  // takes whatever side table the source keeps with it, and leaves every blurb
  // and every cached work text an orphan the tidy-up offers to delete.
  const notWritten: NotWritten | undefined = blocked
    ? 'blocked'
    : opts.requireLogin && !loggedIn
      ? 'logged-out'
      : listed.length === 0 && works.length === 0 && !countsNone && await snapshotSize(cacheKey) > 0
        ? 'emptied'
        : undefined

  if (!notWritten) {
    const caughtUp = !recoveryBlocked && (!!read.satisfied || loadedPages >= fetchedPages)
    await writeSnapshot(cacheKey, works, written, { caughtUp })
    await onPersist?.(works, { caughtUp })
  }
  else if (notWritten === 'blocked' && (loggedIn || !opts.requireLogin)) {
    await keep(scraped)
  }

  return {
    works,
    loadedPages,
    fetchedPages,
    totalPages,
    blocked: !!blocked,
    recoveryBlocked,
    truncated: fetchedPages < totalPages,
    loggedIn,
    written: !notWritten,
    notWritten,
  }
}
