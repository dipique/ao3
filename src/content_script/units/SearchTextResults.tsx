import type { OpenOptions, SearchSource } from '#content_script/searchView/host.tsx'
import type { UnitClass } from '#content_script/Unit.js'

import { ADDON_CLASS, dateFilterOf, getArchiveLink, newestUpdatedFirst, textSearchKey, withoutDateBounds } from '#common'
import { linkedTo, resumeView } from '#content_script/lists/openLink.ts'
import { pageOptions } from '#content_script/pageOptions.ts'
import { VIEW_UNITS } from '#content_script/searchView/decorate.ts'
import { refreshIntervalMs } from '#content_script/searchView/freshness.ts'
import { openSearchView, VIEW_READS } from '#content_script/searchView/host.tsx'
import { BY_DATE_UPDATED } from '#content_script/searchView/listedDays.ts'
import { detectFoundCount, detectPageCount } from '#content_script/searchView/scrape.ts'
import { applyStatus } from '#content_script/searchView/status.ts'
import { unitReading } from '#content_script/Unit.js'
import React from '#dom'

const FEATURE = `${ADDON_CLASS}--search-text-results`
const BUTTON_CLASS = `${FEATURE}--button`

/**
 * Local layout prefs id — one for the feature, not one per query. The reader
 * wants the same columns, facet order and sort whatever they searched for.
 */
const SOURCE_ID = 'text-search'

/** The results list on `/works/search`, or null when the page is the form. */
function resultsList(): HTMLOListElement | null {
  if (!/^\/works\/search\/?$/.test(location.pathname))
    return null
  // `?edit_search=true` re-renders the form with the query filled in and no
  // results, and a bare `/works/search` is the form too — in both, this is absent.
  return document.querySelector<HTMLOListElement>('#main.works-search ol.work.index.group')
}

/**
 * The "427,247 Found" heading's number, or null if AO3 didn't print one. Only
 * ever used to tell the reader how much they're not getting; the load itself is
 * bounded by the page count.
 */
function foundCount(doc: Document = document): number | null {
  return detectFoundCount(doc)
}

/**
 * Search results the reader can actually filter. AO3's works text search takes
 * a query and hands back a paged list with a sort dropdown and nothing else —
 * no facets, no way to see which fandoms or tags the matches cluster in. This
 * unit adds a "Search these results" button to the results page that loads them
 * into the same in-memory filterable view the Marked for Later page and the
 * uncommon-tag pages use. A saved list's own links open its view whatever the
 * switch for the button says ({@link file://./../lists/openLink.ts}).
 *
 * A text search is the one source that routinely runs to hundreds of thousands
 * of works, so the shared host's result ceiling
 * ({@link file://./../searchView/host.tsx}) does the arguing: over the limit,
 * the reader is shown the totals and asked whether to load the first N in the
 * Archive's own order, or go back and narrow the query. Everything else — the
 * cached snapshot, background refresh, back to list — is the host's too; this
 * unit only says where the works come from and where the view goes.
 */
export class SearchTextResults extends unitReading('savedLists', 'searchListingsRefreshHours', 'searchTextResults', 'trackedLists', 'workMarks', ...VIEW_READS) {
  static override get name() { return 'SearchTextResults' }
  override get enabled() { return this.options.searchTextResults || linkedTo('text-search') }

  static override get follows(): readonly UnitClass[] { return VIEW_UNITS }

  /** The view is the search host's to patch, and nothing else this unit draws shows a mark. */
  override marksChanged(): void {}

  override async ready(): Promise<void> {
    const list = resultsList()
    // No results list means the form, or a search that matched nothing.
    if (!list || !list.querySelector('li.blurb'))
      return

    if (this.options.searchTextResults) {
      // The "Edit Your Search" subnav — the page's one row of actions, and the
      // natural neighbour for an action that reworks the same results.
      const subnav = document.querySelector('#main.works-search ul.navigation.actions')
      if (!subnav || subnav.querySelector(`.${BUTTON_CLASS}`))
        return

      const button = (
        <button type="button" class={`${ADDON_CLASS}  ${BUTTON_CLASS}`}>Search these results</button>
      ) as HTMLElement as HTMLButtonElement
      button.addEventListener('click', () => {
        void this.openView(list)
      })
      subnav.append(this.own(<li class={ADDON_CLASS}>{button}</li>))
      this.logger.debug('Search text results button added.')
    }

    // A view on screen is drawn again under the options now, where the reader
    // left it (say after a "Hide tag" from a context menu). Failing that, a
    // saved list's open URL or refining link opens on the list's filter.
    resumeView(this.options, 'text-search', snapshotKey(), opts => this.openView(list, opts))
  }

  async openView(list: HTMLOListElement, opts: OpenOptions = {}): Promise<void> {
    await openSearchView(this.source(list), pageOptions(), { ...opts, by: this.name })
  }

  /** Everything the shared host needs to know about a works search's results. */
  source(list: HTMLOListElement): SearchSource {
    return {
      id: SOURCE_ID,
      cacheKey: snapshotKey(),
      descriptor: () => {
        const dateFilter = dateFilterOf(location.href)
        return {
          sourceId: SOURCE_ID,
          label: searchLabel(),
          // `pageQuery` carries the whole search and drops `edit_search`; which
          // page it names doesn't matter, since a refresh sets its own. The
          // dates it was read between are kept beside it, as the key leaves them out.
          listUrl: withoutDateBounds(getArchiveLink(`${location.pathname}?${pageQuery(1)}`)),
          ...(dateFilter ? { dateFilter } : {}),
        }
      },
      pageUrl: page => getArchiveLink(`${location.pathname}?${pageQuery(page)}`),
      pageCount: () => detectPageCount(document),
      resultCount: foundCount,
      // Only sorted by date updated, newest first, when the reader chose it.
      newestFirst: () => (newestUpdatedFirst(location.href, false) ? BY_DATE_UPDATED : null),
      refreshInterval: () => refreshIntervalMs(this.options.searchListingsRefreshHours),
      // The results, their pagination, and the count heading — which says how
      // many the Archive matched, not how many we loaded, so leaving it up over
      // a capped view would only mislead. The view carries its own count.
      nativeElements: () => [
        list,
        ...document.querySelectorAll('#main.works-search ol.pagination.actions, #main.works-search h3.heading:not(.landmark)'),
      ],
      mount: (container) => {
        const anchor = document.querySelector('#main.works-search ul.navigation.actions') ?? list
        anchor.after(container)
      },
      // Marks and progress apply to any work, so the Status facet is worth
      // having here too — just not switched on by default (see `defaultStatus`).
      prepare: works => applyStatus(works, this.options),
      viewConfig: {
        // "marked" is really the order the source listed them in — here whatever
        // the search was sorted by when the reader pressed the button.
        sortLabels: { marked: 'Search order' },
        // Browsing results isn't triage: opening on "Ready" only would quietly
        // hide every work the reader has already started.
        defaultStatus: [],
      },
      emptyMessage: 'No works found for this search.',
      errorMessage: 'Could not load the results for this search.',
    }
  }
}

/**
 * The current search's query string with `page` set to `page`. Everything else
 * — every `work_search[…]` field, the sort — is carried through untouched, so
 * the scrape walks exactly the list the reader is looking at.
 */
/**
 * What this search was, for the snapshot's label. AO3 puts the words in
 * `work_search[query]`; a search made entirely of dropdowns has none, and gets
 * named after the thing it is instead.
 */
function searchLabel(): string {
  const query = new URLSearchParams(location.search).get('work_search[query]')?.trim()
  return query ? `Works search: ${query}` : 'Works search'
}

function pageQuery(page: number): string {
  const params = new URLSearchParams(location.search)
  params.set('page', String(page))
  // Nothing to do with the results; only re-renders the form.
  params.delete('edit_search')
  return params.toString()
}

/**
 * Snapshot cache key for the search in the current URL ({@link textSearchKey}).
 * The search between dates is the same search, as a filtered listing between
 * dates is the same listing: its *Date Updated* bounds are kept beside the
 * copy as its date filter.
 */
function snapshotKey(): string {
  return textSearchKey(location.search)
}
