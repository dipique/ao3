import type { OpenOptions, SearchSource } from '#content_script/searchView/host.tsx'
import type { UnitClass } from '#content_script/Unit.js'

import { ADDON_CLASS, getArchiveLink, tagWorksKey } from '#common'
import { linkedTo, resumeView } from '#content_script/lists/openLink.ts'
import { pageOptions } from '#content_script/pageOptions.ts'
import { HOST } from '#content_script/searchView/classes.ts'
import { VIEW_UNITS } from '#content_script/searchView/decorate.ts'
import { refreshIntervalMs } from '#content_script/searchView/freshness.ts'
import { openSearchView, VIEW_READS } from '#content_script/searchView/host.tsx'
import { detectPageCount } from '#content_script/searchView/scrape.ts'
import { applyStatus } from '#content_script/searchView/status.ts'
import { TAG_BLURB_SELECTOR as BLURB_SELECTOR, tagPageName, uncommonTagPage } from '#content_script/tagPage.ts'
import { unitReading } from '#content_script/Unit.js'
import React from '#dom'

const FEATURE = `${ADDON_CLASS}--search-tag-works`
const LINK_CLASS = `${FEATURE}--link`

/**
 * Local layout prefs id. One for the feature, not one per tag — the reader wants
 * the same columns and sort every time they search a tag, whichever tag it is.
 */
const SOURCE_ID = 'tag-works'

/**
 * A non-canonical (uncommon) tag can't be filtered on: AO3 gives its page a
 * plain paged list of works and no sort/filter sidebar at all. This unit adds a
 * "Search these works" link to the sentence that says so, which loads every page
 * of that list into the same in-memory filterable view the Marked for Later page
 * uses — the one thing AO3 won't do for these tags. A saved list's own links
 * open its view whatever the switch for the link says
 * ({@link file://./../lists/openLink.ts}).
 *
 * All the machinery (cached snapshot, background refresh, back to list) is the
 * shared search-view host ({@link file://./../searchView/host.tsx}); this unit
 * only describes where the works come from and where the view goes.
 */
export class SearchTagWorks extends unitReading('savedLists', 'searchListingsRefreshHours', 'searchTagWorks', 'trackedLists', 'workMarks', ...VIEW_READS) {
  static override get name() { return 'SearchTagWorks' }
  override get enabled() { return this.options.searchTagWorks || linkedTo('tag-works') }

  static override get follows(): readonly UnitClass[] { return VIEW_UNITS }

  /** The view is the search host's to patch, and nothing else this unit draws shows a mark. */
  override marksChanged(): void {}

  override async ready(): Promise<void> {
    const page = uncommonTagPage()
    if (!page)
      return
    const { profile, listbox } = page
    if (profile.querySelector(`.${LINK_CLASS}`))
      return

    // The "…has not been marked common and can't be filtered on (yet)" sentence
    // sits between the parent tags and the works. Hang the link off the end of
    // it, so the offer reads as the answer to what it just said. If AO3 ever
    // stops printing it, fall back to a paragraph of our own in the same place.
    // Past the view, which goes in just after it.
    let previous = listbox.previousElementSibling
    if (previous?.classList.contains(HOST))
      previous = previous.previousElementSibling
    let notice: HTMLElement
    if (previous instanceof HTMLParagraphElement) {
      notice = previous
    }
    else {
      notice = this.own(<p class={ADDON_CLASS} />) as HTMLElement
      listbox.before(notice)
    }

    let link: HTMLButtonElement | null = null
    if (this.options.searchTagWorks) {
      const offer = (
        <button type="button" class={`${ADDON_CLASS}  ${LINK_CLASS}`}>Search these works</button>
      ) as HTMLElement as HTMLButtonElement
      offer.addEventListener('click', () => {
        void this.openView(notice, listbox, offer)
      })
      // The space before it stays when a re-run takes the offer away, for the
      // next one to sit after.
      if (notice.lastChild?.nodeValue !== ' ')
        notice.append(' ')
      notice.append(this.own(offer))
      link = offer
      this.logger.debug('Search tag works link added.')
    }

    // A view on screen is drawn again under the options now, where the reader
    // left it (say after a "Hide tag" from a context menu). Failing that, a
    // saved list's open URL or refining link opens on the list's filter.
    resumeView(this.options, 'tag-works', snapshotKey(), opts => this.openView(notice, listbox, link, opts))
  }

  async openView(
    notice: HTMLElement,
    listbox: HTMLElement,
    link: HTMLElement | null,
    opts: OpenOptions = {},
  ): Promise<void> {
    await openSearchView(this.source(notice, listbox, link), pageOptions(), { ...opts, by: this.name })
  }

  /** Everything the shared host needs to know about a tag's works listing. */
  source(notice: HTMLElement, listbox: HTMLElement, link: HTMLElement | null): SearchSource {
    return {
      id: SOURCE_ID,
      cacheKey: snapshotKey(),
      descriptor: () => ({
        sourceId: SOURCE_ID,
        label: `Tag: ${tagPageName()}`,
        listUrl: getArchiveLink(location.pathname),
        // A tag page lists bookmarks below the works in a second `ul.index.group`,
        // so a refresh has to be scoped the same way this scrape is.
        blurbSelector: BLURB_SELECTOR,
      }),
      // The path already carries the tag, percent-encoded the way AO3 wants it;
      // built from the path alone so opening from page 3 still starts at page 1.
      pageUrl: page => getArchiveLink(`${location.pathname}?page=${page}`),
      pageCount: () => detectPageCount(listbox),
      refreshInterval: () => refreshIntervalMs(this.options.searchListingsRefreshHours),
      blurbSelector: BLURB_SELECTOR,
      // The native list, and the link that opened the view — the view has its own
      // "Back to list" button, and both come back when it does. The sentence
      // itself stays: it's still the reason the reader is looking at our view.
      nativeElements: () => (link ? [listbox, link] : [listbox]),
      mount: container => notice.after(container),
      // Marks and progress apply to any work, so the Status facet is worth
      // having here too — just not switched on by default (see `defaultStatus`).
      prepare: works => applyStatus(works, this.options),
      viewConfig: {
        // "marked" is really the order the source listed them in, which here is
        // the Archive's own ordering for the tag rather than anything the reader did.
        sortLabels: { marked: 'Archive order' },
        // Browsing a tag isn't triage: opening on "Ready" only would quietly hide
        // every work the reader has already started.
        defaultStatus: [],
      },
      emptyMessage: 'No works found for this tag.',
      errorMessage: 'Could not load the works for this tag.',
    }
  }
}

/**
 * Snapshot cache key for the tag in the current URL ({@link tagWorksKey}). The
 * raw path segment, so it stays stable however AO3 chooses to escape the tag's
 * name.
 */
function snapshotKey(): string {
  return tagWorksKey(location.pathname)
}
