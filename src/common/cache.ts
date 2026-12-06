import type { BlurbFields } from './blurbFields.ts'
import type { DeletedWork } from './deletedWorks.ts'
import type { RuleTiming } from './ruleTiming.ts'
import type { ReviewBasis } from './trackedLists.ts'
import type { DatedCopy, ReadClaim } from './trackedReads.ts'

import { createStorage } from './storage.ts'

/**
 * Everything needed to re-fetch a listing from somewhere that isn't the AO3 page
 * it came from — the options page, which has no `location`, no live document to
 * read a page count off, and none of the closures a `SearchSource` is built from.
 *
 * Stored with the snapshot rather than derived, because by the time anything
 * wants to refresh a list, the page that knew how to build its URL is long gone.
 */
export interface SnapshotDescriptor {
  /** The `SearchSource` id this came from, e.g. `marked-for-later`. */
  sourceId: string
  /** Human label for the options list, e.g. `Marked for Later — someuser`. */
  label: string
  /**
   * Absolute URL of the listing, page unspecified. Callers set the page with
   * `withPage` ({@link file://./listUrl.ts}) rather than appending to it.
   * For a filtered listing, the whole listing: a page read between dates keeps
   * them in {@link dateFilter} instead.
   */
  listUrl: string
  /**
   * The date filter the listing was read under, as a query: a filtered
   * listing's *Date Updated* bounds, which {@link listUrl} leaves out. Only
   * whether a kept copy is the read an open asks for looks at it
   * ({@link file://./../content_script/searchView/freshness.ts}). A refresh
   * reads {@link listUrl} alone, and writes none. Absent for a read with no
   * date filter.
   */
  dateFilter?: string
  /** Where the blurbs sit, when the source needs something other than the default. */
  blurbSelector?: string
}

/**
 * A list as it was stored before blurbs were shared between lists: every work's
 * blurb HTML, inline. Nothing writes this shape any more. It is read only to
 * migrate it (see the background's migrations), and — for the release that does
 * that — by a reader that opens a list before the migration has reached it.
 */
export interface LegacySearchSnapshot {
  /** 1 (no descriptor) or 2. */
  version: number
  scrapedAt: number
  /** Each work's blurb `outerHTML`, in list order. */
  blurbsHtml: string[]
  descriptor?: SnapshotDescriptor
}

/**
 * One stored list: which works it holds, in order, and how to fetch it again.
 *
 * **Keys, not blurbs.** A work's blurb is stored once, under the work
 * ({@link file://./blurbRecord.ts}), however many lists hold it — the same
 * work on Marked for Later, the read list and a tag search used to be three
 * copies of its markup, and every list write rewrote every copy. What a list
 * keeps is the short id each blurb (and each work's cached text) is found by.
 */
export interface StoredList {
  /** Schema version — {@link file://./blurbRecord.ts}'s `LIST_VERSION`. */
  v: number
  /** Epoch ms the listing was last scraped (for "as of" display). */
  scrapedAt: number
  /**
   * Epoch ms a read last caught the copy up with its listing: read it from the
   * top down to everything changed since the read before. What staleness counts
   * from, and how far back an automatic refresh of a listing that runs newest
   * first reads. 0 for never; absent on a copy stored before this was kept,
   * which counts as caught up at `scrapedAt`.
   */
  caughtUpAt?: number
  /**
   * Ordered short work ids (`packOrderedIds` in {@link file://./workId.ts}).
   * The order is the listing's, and is what the view's "listing order" sort shows.
   */
  ids: string
  /**
   * How to re-fetch this listing. Absent on a list first stored before
   * descriptors existed — it still renders, it just can't be refreshed until the
   * reader visits its page once more.
   */
  descriptor?: SnapshotDescriptor
  /**
   * Markup that belongs to this list rather than to the work, by short id — the
   * reading-history block ("Last visited … (Marked for Later.)") a readings page
   * ends each blurb with, its forms taken out. Kept here so a tag search that
   * refreshes a shared blurb can't take "Last visited" off the read list, nor a
   * readings scrape put it on a tag search.
   */
  ctx?: { [sid: string]: string }
  /**
   * A tracked list's copy, as far as it has been read by date: each work's
   * day, and the stretch of days it is complete for. Absent on an untracked
   * list's copy, and on one never read by date.
   */
  dated?: DatedCopy
}

/**
 * Local (never-synced) UI preferences for one application of the in-memory search
 * view, keyed by an app id (e.g. `marked-for-later`). Stored as plain strings so
 * this module stays independent of the content-script facet types; the search
 * view casts them back to its own `FacetKey`/`SortKey` unions.
 */
export interface SearchViewPrefs {
  /** Facet groups the user has collapsed. */
  collapsed?: string[]
  /** The user's custom facet-group order (a permutation of the facet keys). */
  order?: string[]
  /** Last-used sort field. */
  sort?: string
  /** Last-used sort direction. */
  dir?: 'asc' | 'desc'
}

/**
 * The work ids on one user's Marked for Later list as of the last bulk scrape.
 * Lets listings show the saved indicator without a request per work; see
 * {@link file://./../content_script/markedForLaterIndex.ts} for what it can and
 * can't be trusted to say.
 */
export interface MarkedForLaterIndex {
  /** The (lower-cased) AO3 user the ids belong to; '' when there's no index yet. */
  userId: string
  /** Epoch ms the index was last written. */
  updatedAt: number
  /**
   * Epoch ms the list it was written from last caught up with AO3's
   * ({@link StoredList.caughtUpAt}); absent or 0 for never. While recent, the
   * index answers for works off it too (`savedIndexAnswers`).
   */
  caughtUpAt?: number
  /** The saved work ids, delta-packed like the read/favourite marks. */
  ids: string
}

/**
 * The facts about the review window a tracked-lists review is showing, beside
 * the window's works — which are an ordinary stored list, under one key, like
 * any other ({@link StoredList}).
 *
 * It exists because the works alone don't say what range they are, which lists
 * they came from, or whether the window can still be trusted. The window is
 * computed from the tracked lists' copies again whenever the reader's
 * watermark, their set of tracked lists or their target has moved since
 * ({@link ReviewBasis}), and whenever a copy changes while it is open.
 *
 * Local, never synced: it's a cache of what the archive said, and every browser
 * works it out for itself from the synced option.
 */
export interface TrackedReviewCache extends ReviewBasis {
  /** First day of the window (a UTC day number). */
  start: number
  /** Last day of the window, inclusive. */
  end: number
  /** Epoch ms the window was computed, for the refresh interval. */
  computedAt: number
  /**
   * Short work id → the tracked lists that turned that work up, comma-joined:
   * the List source facet's values before they're turned into the lists' current
   * names. Ids rather than names, because a list can be renamed between the
   * window being computed and being shown.
   */
  sources: { [sid: string]: string }
  /**
   * How many works the reader actually sees on each day of the window, keyed by
   * day number — the review toolbar's day strip. Every day of the window is
   * here, empty ones included.
   */
  days: { [day: string]: number }
  /**
   * Tracked lists that couldn't be read while this window was computed. Their
   * works are missing from it, so the range can't simply be marked reviewed:
   * doing so would bury works that were never shown.
   */
  failed: string[]
  /**
   * Tracked lists not yet read through the window's end, and still being read:
   * the window may be missing some of their works.
   */
  pending: string[]
  /**
   * Works earlier windows held and this one doesn't (`packIds`), waiting for
   * their blurbs to be discarded. A reviewed window is disposable by
   * construction, but a blurb fetched moments ago is spared by the store's grace
   * period, so the ids it couldn't take yet wait here for the next write.
   */
  retired: string
}

/**
 * The blurb the options page's blurb display test shows, as loaded or as the
 * reader last edited it. `v` is the shape's version: a record of another is
 * dropped rather than read.
 */
export interface BlurbTestRecord {
  v: number
  fields: BlurbFields
}

export interface Cache {
  chapterDates: { [workId: string]: string[] }
  /**
   * The in-memory search view's stored lists, keyed by source (e.g.
   * `marked-for-later:USERID`). Lets a future visit render instantly from cache
   * while a fresh scrape runs in the background. Holds work keys only; the
   * blurbs are shared between lists (see {@link StoredList}).
   */
  searchLists: { [key: string]: StoredList }
  /** Per-application local UI prefs for the search view (see {@link SearchViewPrefs}). */
  searchViewPrefs: { [appId: string]: SearchViewPrefs }
  /**
   * Work ids a search view went looking for in its listing and did not find, by
   * snapshot key, delta-packed like the marks. Only a view that knows its works
   * before it scrapes has any: the read list, whose works are the reader's marks
   * and whose listing is AO3's history — where a work marked read without being
   * opened, or read before a history was cleared, is simply not there.
   *
   * Recorded so that an automatic reload doesn't go looking for them again. A
   * work that isn't in the history can only be found by reading all of it, and
   * doing that on a timer for a handful of works that will never turn up is
   * exactly the cost the timer exists to avoid. The Refresh button still looks.
   */
  searchMisses: { [key: string]: string }
  /** Which works are on your Marked for Later list (see {@link MarkedForLaterIndex}). */
  markedForLater: MarkedForLaterIndex
  /**
   * Works AO3 has deleted that a stored list keeps, by short work id (see
   * {@link file://./deletedWorks.ts}). Local: what this browser's reads found.
   */
  deletedWorks: { [sid: string]: DeletedWork }
  /**
   * Op ids from change files imported out of a site export, oldest first.
   *
   * The idempotency ledger for that round trip: an op named here has its mark
   * in the table, so importing the same file twice does nothing, and a later
   * file that still carries an old op can't undo a change made by hand since.
   * Ids only — an op's contents are in the file the reader keeps. An export
   * carries it too, so the exported page knows which of the marks it recorded
   * the extension has taken in.
   */
  appliedChangeOps: string[]
  /**
   * Works an imported change file marked read that are still to be taken off
   * Marked for Later on AO3 — the request failed, or the reader held it back.
   * Every import tries these again, for each work still marked read by then.
   */
  owedArchiveActs: { workId: string, opId: string, at: number }[]
  /** The review window the tracked lists were last computed into (see {@link TrackedReviewCache}). */
  trackedReview: TrackedReviewCache
  /** Which page is reading the tracked lists' records, so no other reads them at once (see {@link ReadClaim}). */
  trackedReadClaim: ReadClaim
  /** The latest passes of the rules over a set of works, oldest first (see {@link RuleTiming}). */
  ruleTimings: RuleTiming[]
  /** The blurb the options page's blurb display test shows, kept until another is loaded over it (see {@link BlurbTestRecord}). */
  blurbTest: BlurbTestRecord | null
}

export const cache = createStorage<Cache>({
  area: 'local',
  name: 'Cache',
  prefix: 'cache.',
  defaults: {
    chapterDates: {},
    searchLists: {},
    searchViewPrefs: {},
    searchMisses: {},
    markedForLater: { userId: '', updatedAt: 0, ids: '' },
    deletedWorks: {},
    appliedChangeOps: [],
    owedArchiveActs: [],
    // An empty range nothing was computed for: `computedAt: 0` and a start past
    // its end say "no window yet" without a second flag to keep in step.
    trackedReview: { start: 0, end: -1, computedAt: 0, reviewedThrough: 0, listsSig: '', target: 0, sources: {}, days: {}, failed: [], pending: [], retired: '' },
    trackedReadClaim: { by: '', at: 0 },
    ruleTimings: [],
    blurbTest: null,
  },
})

// eslint-disable-next-line ts/no-namespace, ts/no-redeclare
export namespace cache {
  export type Id = keyof Cache
}
