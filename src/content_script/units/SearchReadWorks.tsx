import type { ReadingsView } from '#content_script/readingsNav.tsx'
import type { SearchSource } from '#content_script/searchView/host.tsx'
import type { ViewState } from '#content_script/searchView/view.tsx'
import type { UnitClass } from '#content_script/Unit.js'

import { ADDON_CLASS, builtinOpens, getArchiveLink, parseUser, readWorkIdsCached, toast } from '#common'
import { linkedTo, resumeView } from '#content_script/lists/openLink.ts'
import { loadMarkedForLaterIndex } from '#content_script/markedForLaterIndex.js'
import { pageOptions } from '#content_script/pageOptions.ts'
import { anchorItem, hideClearHistory, listChrome, onHistoryPage, readingsUser, showClearHistory, showListChrome } from '#content_script/readingsNav.tsx'
import { recoverReadWorks } from '#content_script/readWorks.ts'
import { readMisses } from '#content_script/searchView/cache.ts'
import { VIEW_UNITS } from '#content_script/searchView/decorate.ts'
import { refreshIntervalMs } from '#content_script/searchView/freshness.ts'
import { closeSearchView, limitFor, openSearchView, searchViewOpener, VIEW_READS } from '#content_script/searchView/host.tsx'
import { BY_LAST_VISIT } from '#content_script/searchView/listedDays.ts'
import { detectPageCount, fetchPageDoc } from '#content_script/searchView/scrape.ts'
import { applyStatus } from '#content_script/searchView/status.ts'
import { unitReading } from '#content_script/Unit.js'
import React from '#dom'

import { SearchMarkedForLater } from './SearchMarkedForLater.tsx'

const FEATURE = `${ADDON_CLASS}--search-read-works`
const BUTTON_CLASS = `${FEATURE}--button`
/** The heading and subnav items that stand in for AO3's own while the view is up. */
const CHROME_CLASS = `${FEATURE}--chrome`

/** What the page calls this list, in its heading and in the subnav. */
const LIST_NAME = 'Read'

const VIEW: ReadingsView = { buttonClass: BUTTON_CLASS, chromeClass: CHROME_CLASS, name: LIST_NAME }

/**
 * Identifies this use of the search view for local layout prefs. One id for the
 * feature, as with every other source — a reader wants the same columns, sort
 * and collapsed groups whichever account they are signed in as.
 */
const SOURCE_ID = 'read-works'

/**
 * Adds a "Search read items" button to your own readings pages, next to the
 * Marked for Later one, that puts **the works you have marked read** — the
 * `read` mark and every verdict that aliases it, Favorite and Good and the rest
 * ({@link readWorkIds}) — into the same in-memory, instantly filterable view,
 * where the Status facet narrows them to one ("everything I called a favourite").
 *
 * **Where the blurbs come from, and why it matters.** A mark table holds work
 * ids and nothing else: no title, no author, no tags, nothing a listing could be
 * drawn or faceted from. So the marked ids are the list, and the archive's own
 * History — the one listing AO3 keeps of works you have read — is scraped as a
 * haystack to find their blurbs in. The view shows the intersection: the works
 * you marked, never merely the ones you visited. That is what
 * {@link SearchSource.select} is, and `satisfied` is what stops the scrape as
 * soon as every marked work has been found rather than reading a history to its
 * end.
 *
 * The gap that leaves is honest and reported: a work marked read that is not in
 * your AO3 history at all — marked from a listing without ever opening it, or
 * read before the archive kept the record — has no blurb to draw, and the view
 * says how many were missed rather than quietly listing fewer works.
 *
 * Offered on the to-read page as well as on History, because the Marked for
 * Later view's "Mark as Read" button is where a work joins this list — the
 * reader is standing in the right place to want it. Opening it from there means
 * the page count can't be read off the document, which is what
 * {@link SearchSource.pageCount}'s promise and {@link SearchSource.firstPageDoc}
 * are for.
 *
 * Its open URL opens it whatever the switch for the button says
 * ({@link file://./../lists/openLink.ts}).
 *
 * Everything generic (cached snapshot, background refresh, back to list) is the
 * shared search-view host ({@link file://./../searchView/host.tsx}).
 */
export class SearchReadWorks extends unitReading('savedLists', 'searchMaxResults', 'searchProfileListsRefreshHours', 'searchReadWorks', 'trackedLists', 'workMarks', ...VIEW_READS) {
  static override get name() { return 'SearchReadWorks' }
  static override get follows(): readonly UnitClass[] { return [SearchMarkedForLater, ...VIEW_UNITS] }
  // Marks are the list; with them off there is nothing this could show.
  override get enabled() { return (this.options.searchReadWorks || linkedTo('read-works')) && builtinOpens('read-works', this.options) }

  static override async clean(): Promise<void> {
    await super.clean()
    showClearHistory()
  }

  /**
   * The view is the search host's to patch, and nothing else this unit draws
   * shows a mark. With the last read mark gone it has nothing left to show.
   */
  override marksChanged(): void {
    if (searchViewOpener() === this.name && !readWorkIdsCached(this.options.workMarks).size) {
      closeSearchView()
      sayNothingMarked()
    }
  }

  override async ready(): Promise<void> {
    // Only your own readings pages, and only when logged in.
    const pageUser = readingsUser()
    if (!pageUser || !document.body.classList.contains('logged-in'))
      return
    const currentUser = parseUser(document)?.userId
    if (!currentUser || currentUser.toLowerCase() !== pageUser.toLowerCase())
      return

    // Only History's own listing offers to clear it; on the to-read page it is
    // hidden for good, and on History while this view is up (see `listChrome`).
    if (!onHistoryPage())
      hideClearHistory()

    if (this.options.searchReadWorks) {
      const host = anchorItem()
      if (!host || host.parentElement?.querySelector(`.${BUTTON_CLASS}`))
        return

      const button = (
        <button type="button" class={`${ADDON_CLASS}  ${BUTTON_CLASS}`}>Search read items</button>
      ) as HTMLElement as HTMLButtonElement
      button.addEventListener('click', () => {
        void this.openView(pageUser)
      })
      host.after(this.own(<li class={ADDON_CLASS}>{button}</li>))
      this.logger.debug('Search read items button added.')
    }

    // A view on screen is drawn again under the options now, where the reader
    // left it. Failing that, its open URL opens it.
    resumeView(this.options, 'read-works', snapshotKey(pageUser), opts => this.openView(pageUser, opts))
  }

  async openView(userId: string, opts: { initialState?: ViewState, refresh?: boolean } = {}): Promise<void> {
    // Nothing marked means nothing to look for, and a whole history read to
    // discover it. Say so instead.
    if (!readWorkIdsCached(this.options.workMarks).size) {
      // A view drawn again with its last mark gone has nothing left to show.
      if (opts.initialState)
        closeSearchView()
      sayNothingMarked()
      return
    }
    // The Status facet's "Marked for later" value is read synchronously per work
    // from an index that has to be loaded once per page run. On the to-read page
    // the Marked for Later view loads it; on History nothing else does, and a
    // work saved for a re-read is worth seeing here.
    await loadMarkedForLaterIndex(userId).catch(err => this.logger.error('Could not read the saved-work index', err))
    const absent = await readMisses(snapshotKey(userId)).catch((err) => {
      this.logger.error('Could not read the works the last scrape missed', err)
      return new Set<string>()
    })
    await openSearchView(this.source(userId, absent), pageOptions(), { ...opts, by: this.name })
  }

  /**
   * Everything the shared host needs: the marked works to look for, read from
   * the marks as they stand each time, the history to look for them in, and
   * which of them the last scrape looked for and didn't find (kept up to date as
   * scrapes finish, which is why it is a live set).
   */
  source(userId: string, absent: Set<string>): SearchSource {
    const wanted = (): ReadonlySet<string> => readWorkIdsCached(this.options.workMarks)
    const listUrl = getArchiveLink(`/users/${userId}/readings`)
    // Page 1, when counting the pages had to fetch it (see `pageCount`). One-shot:
    // whoever reads it next is the scrape that the count was worked out for.
    let firstPage: Document | undefined
    // Said once per open, not once per load: the view renders from cache and
    // again after the background refresh, and the shortfall is the same news
    // both times.
    let reported = false
    return {
      id: SOURCE_ID,
      cacheKey: snapshotKey(userId),
      descriptor: () => ({
        sourceId: SOURCE_ID,
        label: `Read works — ${userId}`,
        listUrl,
      }),
      pageUrl: page => `${listUrl}?page=${page}`,
      // Opened over the to-read page, there is nothing native to go back to —
      // that page is itself a search view — so the subnav's Marked for Later
      // link is the way back. Over History, "Back to list" means History.
      replacesListing: !onHistoryPage(),
      refreshInterval: () => refreshIntervalMs(this.options.searchProfileListsRefreshHours),
      // Thousands of works that almost never change: an automatic reload only
      // goes looking for works marked since the list was stored. Not for the
      // ones the last scrape already looked for and didn't find, either — a work
      // missing from the history can only be ruled out by reading all of it, and
      // doing that every day for works that aren't there is the cost this avoids.
      topUp: (stored) => {
        const have = new Set(stored.map(work => work.workId))
        const missing = new Set([...wanted()].filter(id => !have.has(id) && !absent.has(id)))
        if (!missing.size)
          return null
        return {
          satisfied: ids => [...missing].every(id => ids.has(id)),
          select: works => works.filter(work => missing.has(work.workId)),
        }
      },
      pageCount: async () => {
        if (onHistoryPage())
          return detectPageCount(document)
        firstPage = await fetchPageDoc(`${listUrl}?page=1`)
        return detectPageCount(firstPage)
      },
      firstPageDoc: () => {
        const doc = firstPage
        firstPage = undefined
        return doc
      },
      // History runs from the work last visited, so an automatic top-up stops
      // looking once it reaches back past the last read; a work marked since
      // and visited before then is fetched from its own page (`recover`).
      newestFirst: () => BY_LAST_VISIT,
      // The list is the marks; the history is only where their blurbs live.
      select: works => works.filter(work => wanted().has(work.workId)),
      // Stateless on purpose. The source outlives a single scrape — a background
      // refresh reuses it — so a running tally of what is left to find would be
      // empty by the second scrape and stop it on its first page.
      satisfied: ids => [...wanted()].every(id => ids.has(id)),
      // Nothing here is hidden: every work is one the reader marked themselves,
      // and the whole point of the list is to look back over what they marked —
      // a verdict set to hide its works would otherwise empty the very list that
      // exists to show them.
      hidesNothing: true,
      // Whichever of the two listings this page is showing, plus its pagination
      // — and the heading and subnav item that say which list that is, which
      // `mount` stands in for.
      nativeElements: () => [
        ...document.querySelectorAll('#main ol.reading.work.index.group, #main ol.pagination'),
        ...listChrome(VIEW),
      ],
      mount: (container) => {
        const anchor = document.querySelector('#main ul.navigation.actions')
          ?? document.querySelector('#main ol.reading.work.index.group')
        anchor?.after(container)
        showListChrome(VIEW, userId)
      },
      unmount: () => {
        for (const el of document.querySelectorAll(`.${CHROME_CLASS}`))
          el.remove()
      },
      // A read work in no history is fetched from its own page; only one whose
      // page fails is written off (and remembered, for `topUp` above to skip).
      recover: (works, opts) => recoverReadWorks(snapshotKey(userId), wanted(), works, opts),
      prepare: (works, { fresh }) => {
        applyStatus(works, this.options)
        if (!fresh || reported)
          return
        // Only of a set just scraped, and only against what a whole one could
        // have held: a cached render answers an older question (marks made since
        // are simply not in it yet), and a list cut short by the reader's own
        // works ceiling is not a list with anything missing from it.
        const reachable = Math.min(wanted().size, limitFor(this.options))
        const missed = reachable - works.length
        if (missed <= 0)
          return
        reported = true
        toast(
          `${missed.toLocaleString()} of your ${wanted().size.toLocaleString()} read works couldn’t be loaded from AO3 — deleted, locked, or not reached yet.`,
          { type: 'error' },
        )
      },
      viewConfig: {
        // "marked" is the order the haystack listed them in, which for History is
        // most recently opened first.
        sortLabels: { marked: 'Date last visited' },
        // Every work here has a verdict already, so opening on "Ready" would hide
        // the whole list behind a facet the reader never set.
        defaultStatus: [],
      },
      emptyMessage: 'None of the works you’ve marked read could be loaded from AO3.',
      errorMessage: 'Could not load your reading history.',
    }
  }
}

function snapshotKey(userId: string): string {
  return `${SOURCE_ID}:${userId}`
}

function sayNothingMarked(): void {
  toast('You haven’t marked any works as read yet.', { type: 'error', name: 'nothing-marked' })
}
