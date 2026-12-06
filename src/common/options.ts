import type { Completion, Crossovers, Language, TextReplacement } from './data.ts'
import type { Rule, RuleColors, RulePriorityDefaults } from './rules.ts'
import type { SavedListsOption } from './savedLists.ts'
import type { TagSets } from './tagSets.ts'
import type { TrackedListsOption } from './trackedLists.ts'
import type { WordCountRange } from './wordCount.ts'
import type { WorkMarks } from './workMarks.ts'

import { OPTION_DEFAULTS } from './optionDefaults.ts'
import { createStorage } from './storage.ts'

export interface ThemeOption {
  chosen: 'inherit' | 'dark' | 'light'
  current: 'dark' | 'light'
}

export interface Options {
  showTotalTime: boolean
  showTotalFinish: boolean
  showChapterWords: boolean
  showChapterTime: boolean
  showChapterFinish: boolean
  showChapterDate: boolean
  wordsPerMinute: number
  showKudosHitsRatio: boolean

  /**
   * How the crossover filter and {@link hideMarkedForLater} take a work out of
   * a listing: `true` collapses it to a reason line with a "Show" button,
   * `false` hides it outright.
   *
   * Rules answer this for themselves, through their `'collapse'` / `'hide'`
   * {@link Rule.behavior}, and work marks through their own `hideMode`.
   */
  hideShowReason: boolean
  hideShowMatchedValues: boolean
  hideCrossovers: { enabled: boolean, maxFandoms: number }
  /**
   * Take the works on the reader's Marked for Later list out of AO3's own
   * listings, the way {@link hideShowReason} says. Read from the cached list
   * index, so it knows the list as the Marked for Later view last loaded it,
   * plus the saves and removals made since. Never inside a search view, whose
   * Status filter covers it, nor on the reader's own readings pages.
   */
  hideMarkedForLater: boolean
  /**
   * The Rules list — one list covering tags, fandoms, authors, works and series
   * (it replaces the four separate `hideTags`/`hideAuthors`/`hideWorks`/
   * `hideSeries` lists; see the migration in `background/migrations.ts`). What
   * each rule matches is its `target`; see {@link Rule}.
   */
  rules: RulePriorityDefaults & {
    enabled: boolean
    /** The rules themselves, in no particular order (the options list sorts for display). */
    filters: Rule[]
    /**
     * Default highlight colour per rule target, overriding
     * {@link DEFAULT_RULE_COLORS}. Keyed by target so the defaults are data —
     * a fandom rule and a character rule can differ without either being a
     * separate setting.
     */
    colors: RuleColors
  }
  /**
   * Sets that change a work's tags: each has an action, input tags and output
   * tags. Wherever the extension reads a work's tags, the sets are applied
   * before the rules see them. See {@link TagSets}.
   */
  tagSets: TagSets
  /**
   * Show each work's tags as AO3 lists them, before tag sets and Hide Tag rules
   * change them. Rules still match the changed tags. Toggled from the floating
   * toolbar; this browser only.
   */
  showOriginalTags: boolean
  /**
   * Narrow the search itself to match the rules, instead of only hiding what it
   * returns. Whenever a rule takes a work out of a listing *outright*, one value
   * that did it is ticked in AO3's own Sort & Filter sidebar (or typed into its
   * "excluded tags" field), so the next search never fetches that work at all —
   * which is what stops a page of twenty from arriving with one work left on it.
   * Only one per work, however many values hid it, so a broad `contains` rule
   * can't balloon the query. Inside one of our own search views every reason
   * becomes a facet exclusion instead, which the view applies as it goes.
   *
   * The controls are only filled in; nothing is submitted, so a native listing
   * takes effect when the reader runs the search — which a prompt offers to do.
   */
  autoExcludeHidden: boolean
  /**
   * The weakest rule priority {@link autoExcludeHidden} hands to a search filter.
   * A hide rule below it still hides its works, but is left out of the search:
   * the filter reaches every page of results, where an "always show" stronger
   * than that rule may be keeping works the reader hasn't seen yet. See
   * `excludesFromSearch`.
   */
  autoExcludeMinPriority: number
  /**
   * Per-work marks (read, favorite, and the finer dispositions), plus how each
   * one behaves. Unlike the rules these grow one entry per work you finish, so
   * the id sets are stored delta-packed — see {@link file://./workMarks.ts}.
   */
  workMarks: WorkMarks
  /**
   * Press R on a work — on AO3 or in an offline copy — for the rating grid:
   * every mark it can take, in colour, chosen with one click each (see
   * {@link file://./markGrid.ts}). Only while {@link workMarks} is on.
   */
  markGrid: boolean
  /**
   * The rating grid stays open as marks are chosen, and writes them all when it
   * is dismissed. Toggled from the grid itself; this browser only.
   */
  markGridPinned: boolean

  /**
   * Discard a stored blurb as soon as no stored list holds it — when a refresh
   * drops a work from a list, or a list is deleted — instead of leaving it for
   * the "Discard orphans" button. Blurbs are one scrape away, unlike work text,
   * which this never touches. Off by default: tidying stays something the
   * reader asks for.
   */
  pruneOrphanedBlurbs: boolean
  /**
   * Save every page of a work's comments with its cached text, for an offline
   * copy to show under the work. Each further page of comments is one more
   * request for the work page. Off by default.
   */
  cacheComments: boolean
  /**
   * Which works a visit to their own page caches the text of, from the page
   * itself rather than another request: works on the reader's Marked for Later
   * list, works in any tracked list's stored copy, or none (`null`). Only a page
   * holding the whole work — and, with {@link cacheComments}, its comments —
   * is kept. Off by default.
   */
  opportunisticCache: null | 'markedForLater' | 'tracked'
  /**
   * A visit to a work's own page rewrites the work's stored blurb from the
   * page, when one is stored. Off by default.
   */
  opportunisticBlurbs: boolean
  /**
   * A download icon beside each work's title, on listings and the work's own
   * page, showing how much of the work is cached: nothing, its blurb, or its
   * blurb and text. Each press keeps the blurb, then the text, then forgets
   * both. Off by default.
   */
  cacheStateButton: boolean

  compressSearchUrls: boolean
  tagToolbar: boolean
  fandomToolbar: boolean
  markForLaterToolbar: boolean
  /**
   * An outlined Marked for Later icon beside the title of each work that is
   * neither read nor saved, which saves it in one click. Only while
   * {@link markForLaterToolbar} is on.
   */
  markForLaterButton: boolean
  /**
   * Add the "Show N filtered works" pill to the floating toolbar, which
   * temporarily reveals works any filter hid, and the works AO3 hides because
   * the reader muted their author. Only that pill: the toolbar itself is always
   * there, because its options pill applies on every page.
   */
  filterToolbar: boolean
  hideAuthorToolbar: boolean
  subscribeAuthorToolbar: boolean
  muteAuthorToolbar: boolean
  /**
   * Master switch for the extension's in-page right-click / long-press context
   * menus. When off, our menus stay out of the way and the browser's native menu
   * shows on links again (the on-page indicators still open their menus).
   */
  contextMenusEnabled: boolean
  /**
   * When on, a plain left-click / tap on a decorated tag, fandom, or author link
   * opens its context menu instead of following the link. The menu's "Open" item
   * (always present) follows the link, so navigation is never lost.
   */
  openMenuOnClick: boolean
  /** Replace your own Marked for Later page with one filterable view of every page of it. */
  searchMarkedForLater: boolean
  /**
   * How many hours the search views on your own readings pages — Marked for
   * Later and the read list — go on trusting the copy they stored before
   * opening one reloads it in the background. `0` reloads on every open. A
   * view's own Refresh button always reloads, whatever this says.
   *
   * Both lists run to hundreds or thousands of works, which is dozens of page
   * requests or more, and doing that on every visit is a reliable way to be
   * rate-limited by AO3 — which is when a reload is slowest and least likely to
   * finish. The read list's automatic reload is also only a top-up; see
   * `SearchSource.topUp`.
   */
  searchProfileListsRefreshHours: number
  /**
   * How many hours the search views of the archive's listings — an uncommon
   * tag's works, a series, a works search, a filtered listing — go on trusting
   * the copy they kept before opening one reads the listing again. `0`, the
   * default, reads it on every open. A view's own Refresh button always
   * reloads, whatever this says.
   *
   * A walk reads a listing up to the works ceiling, which at the default is
   * fifty pages. A filtered listing keeps one copy for every sort and date
   * range, and a copy read in another of them is read again whatever its age.
   */
  searchListingsRefreshHours: number
  /**
   * On your own readings pages, add a button that puts the works you have marked
   * read — the `read` mark and every verdict aliasing it — into the same
   * filterable view, where the Status facet narrows them to one. Needs
   * {@link Options.workMarks} on: the marks *are* the list.
   */
  searchReadWorks: boolean
  /**
   * On a non-canonical ("uncommon") tag's page — the one AO3 offers no sort or
   * filter for — add a link that loads every page of its works into the same
   * filterable view.
   */
  searchTagWorks: boolean
  /**
   * On a series' page — a plain paged list of the series' works, with no sort or
   * filter of AO3's own — add a button that loads every page of it into the same
   * filterable view.
   */
  searchSeriesWorks: boolean
  /**
   * On a works text-search results page (`/works/search?…`), add a button that
   * loads the results into the same filterable view. Bounded by
   * {@link Options.searchMaxResults} — a bare word matches hundreds of thousands
   * of works, and AO3 pages them twenty at a time.
   */
  searchTextResults: boolean
  /**
   * On a filtered listing — a tag's, an author's or a collection's works, the
   * pages AO3's own Sort & Filter sidebar sorts and filters — add a button that
   * loads the listing into the same filterable view. Off unless the reader
   * switches it on, since AO3 already sorts and filters these. Bounded by
   * {@link Options.searchMaxResults}, as a busy tag's listing runs to tens of
   * thousands of works.
   */
  searchFilteredListing: boolean
  /** How many works to render per page in the search views (paging keeps large lists fast). */
  searchPerPage: number
  /**
   * Ceiling on how many works a search view will scrape into memory. Every page
   * of the listing is a request to AO3's donated infrastructure, so a listing
   * bigger than this is loaded only as far as the ceiling — and only after the
   * reader confirms, since what they get is the first N in the source's own
   * order rather than the whole set.
   */
  searchMaxResults: number
  /**
   * Auto-select a default language in AO3's Sort & Filter Language dropdown
   * (works/bookmark listings and the advanced search page). Only applied when no
   * language is already chosen, so a language already in the URL is respected.
   * `language` null = none set.
   */
  searchLanguage: { enabled: boolean, language: Language | null }
  /**
   * Click a work's word count on a listing for a menu of quick word-count
   * ranges (and a row clearing the current one). Drives AO3's own Word Count
   * filter on native listings, and the in-memory filter inside our search views.
   */
  wordCountToolbar: {
    enabled: boolean
    /**
     * The ranges that menu offers, in the order they're listed. Data, not code —
     * editing the list in the options is the whole feature. Overlaps are
     * allowed; duplicates and invalid bounds are rejected by the editor (see
     * {@link file://./wordCount.ts}).
     */
    ranges: WordCountRange[]
  }
  /**
   * Pre-fill AO3's Word Count filter with this range, at the same point (and
   * under the same "only when nothing is set yet" rule) as
   * {@link Options.searchLanguage}. Either bound may be null for a one-sided
   * range.
   */
  searchWordCount: { enabled: boolean, from: number | null, to: number | null }
  /**
   * Tick this choice in AO3's Completion Status filter, at the same point (and
   * under the same "only when nothing is set yet" rule) as
   * {@link Options.searchLanguage}.
   */
  searchCompletion: { enabled: boolean, completion: Completion }
  /**
   * Tick this choice in AO3's Crossovers filter, likewise. AO3 decides which
   * works are crossovers; {@link Options.hideCrossovers} is our own, cruder
   * count of a work's fandoms.
   */
  searchCrossovers: { enabled: boolean, crossovers: Crossovers }
  /**
   * Click a work's chapter total (or the "Chapters:" label) on a listing for a
   * menu narrowing it to complete works or works in progress. Drives AO3's own
   * Completion Status filter on native listings, and the in-memory Status
   * facet's "Work in Progress" inside our search views — the same split as
   * {@link Options.wordCountToolbar}.
   */
  completionToolbar: boolean
  /**
   * Tracked lists: saved queries — a works search, one of the archive's own
   * filtered works listings, an uncommon tag's works, a series — whose new and
   * updated works are gathered into one review stream. The reader looks through a
   * range of days of that stream, marks whatever deserves marking, and then marks
   * the *range* reviewed; nothing is ever marked reviewed one work at a time.
   *
   * `lists` holds the saved lists tracked right now, one entry each under the
   * list's own id (`savedLists` below), carrying its title and query to every
   * other browser. Tracking a list adds its entry; stopping removes it, and the
   * list stays saved on this browser. See {@link file://./trackedLists.ts} for
   * what each field of an entry means.
   *
   * `reviewedThrough` is the entire review state: the last day marked reviewed,
   * as a UTC day number, so the next window starts the day after it. `0` means
   * nothing has been reviewed yet. It's one number, and reviewing on one browser
   * should count on the others, which is why it syncs along with the entries.
   */
  trackedLists: TrackedListsOption
  /**
   * Every saved list on this browser, by its permanent id: its title and what it
   * searches ({@link file://./savedLists.ts}). Never synced — a list reaches
   * another browser only as a tracked entry — but backed up and exported with
   * the other options. The background keeps it in step with `trackedLists` and
   * the stored lists.
   */
  savedLists: SavedListsOption

  styleWidthEnabled: boolean
  styleWidth: number
  /**
   * On work pages, take over sizing of the work text (`#workskin`): a zoom
   * gesture (Ctrl+scroll / trackpad pinch) over the text changes its font size
   * and reflows it instead of zooming the page, and drag-handles on the text's
   * left/right edges set how wide the reading column is. The actual font scale
   * and width are per-device state kept in the page's `localStorage` (see
   * `ReaderMode`), so they never sync — this flag is only the on/off switch.
   */
  readerMode: boolean
  /** Open a work's page as its entire work (`view_full_work=true`) unless the address says otherwise. */
  showFullWork: boolean
  /** Open a work's page with its comments shown (`show_comments=true`) unless the address aims somewhere else. */
  showComments: boolean
  /**
   * On your own dashboard pages, clicking the red band across the top of the
   * `#dashboard` sidebar folds it away, leaving a thin rail down the left edge
   * of the viewport that clicks it back open. Whether it is currently folded is
   * per-device state in the page's `localStorage` (see `CollapsibleDashboard`),
   * so it follows you from one dashboard page to the next without syncing --
   * this flag is only the on/off switch.
   */
  collapsibleDashboard: boolean
  showStatsColumns: boolean
  /**
   * The `text-align` keyword to force on the work text, or `null` to leave AO3's
   * own alignment alone. These are CSS keywords, not names of our own —
   * `StyleTweaks` interpolates the stored value straight into a rule — so
   * `'justify'` is spelled the way CSS spells it, which is also what the options
   * page has always written.
   */
  forceAlignment: null | 'start' | 'end' | 'justify'
  /** Hide the "muted author" notices that appear where works are hidden because of a muted author. */
  hideMutedAuthorNotices: boolean
  /**
   * Find/replace rules applied to the displayed text of a work, plus whether the
   * work page carries the tools for writing them from the work itself — a button
   * beside any selection, and an underline under everything already replaced
   * that opens the rule behind it. Off means the replacements still apply, they
   * just aren't editable from the page; `tools` says nothing at all when
   * `enabled` is false.
   */
  textReplacements: { enabled: boolean, tools: boolean, rules: TextReplacement[] }

  theme: ThemeOption
  /**
   * Restyle AO3 itself in the options page's dark palette and shapes: a site
   * skin laid over whichever one the reader chose on AO3 (see
   * `content_script/darkSkin.ts`).
   */
  darkSkin: boolean
  /**
   * The options page's bookmarked settings, by the anchor id of each one's row,
   * in the order they were bookmarked. The page's rail lists each under its
   * category and sub-section, as a link to the row. A shortcut on this device's
   * options page, so it never syncs.
   */
  bookmarkedSettings: { ids: string[] }
  user: { userId?: string }

  // Special case - see ./logger.ts
  verbose: boolean
  /**
   * Send every request to AO3 with what the browser sends when the reader loads
   * a page themselves ({@link file://./archiveRequest.ts}). It gets the
   * extension past traffic control AO3 applies on purpose, so it is off unless
   * the reader turns it on, and stays on the browser that turned it on.
   */
  impersonateUserRequests: boolean
}

export const options = createStorage<Options>({
  area: 'local',
  name: 'Options',
  prefix: 'option.',
  // `savedLists` is written by the background as stored lists come and go, and
  // re-running every unit for it would tear down an open search view the moment
  // its list was first stored. `bookmarkedSettings` concerns the options page alone.
  ignoredEvents: ['theme', 'user', 'savedLists', 'bookmarkedSettings'],
  defaults: OPTION_DEFAULTS,
})

// eslint-disable-next-line ts/no-namespace, ts/no-redeclare
export namespace options {
  export type Id = keyof Options
  export type BooleanId = keyof Pick<Options, { [K in keyof Options]: Options[K] extends boolean ? K : never }[keyof Options]>
  export type NumberId = keyof Pick<Options, { [K in keyof Options]: Options[K] extends number ? K : never }[keyof Options]>
}
