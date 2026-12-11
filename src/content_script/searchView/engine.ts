import type { Completion, TagSetIndex } from '#common'
import type { TagView, Work } from '#content_script/blurb.js'

import type { TextQuery } from './textQuery.ts'

import { TagType } from '../../common/data.ts'
import { applyTagSets } from '../../common/tagSets.ts'
import { foldText, parseTextQuery, queryMatches } from './textQuery.ts'

/**
 * DOM-free filter/sort/facet engine for the in-memory search view. Operates on
 * a plain `Work[]` so it is reusable for any aggregated AO3 listing (and unit
 * testable in Node without a DOM).
 */

/** A facetable field. Each maps a work to zero or more string values. */
export type FacetKey
  = | 'status'
    | 'source'
    | 'rating'
    | 'warnings'
    | 'categories'
    | 'fandoms'
    | 'relationships'
    | 'characters'
    | 'freeforms'
    | 'language'

/** Facet groups in sidebar display order. */
export const FACET_KEYS: FacetKey[] = [
  'status',
  'source',
  'rating',
  'warnings',
  'categories',
  'fandoms',
  'relationships',
  'characters',
  'freeforms',
  'language',
]

export const FACET_LABELS: Record<FacetKey, string> = {
  status: 'Status',
  source: 'List source',
  rating: TagType.toPluralString(TagType.Rating),
  warnings: TagType.toPluralString(TagType.ArchiveWarning),
  categories: TagType.toPluralString(TagType.Category),
  fandoms: TagType.toPluralString(TagType.Fandom),
  relationships: TagType.toPluralString(TagType.Relationship),
  characters: TagType.toPluralString(TagType.Character),
  freeforms: TagType.toPluralString(TagType.Freeform),
  language: 'Language',
}

/**
 * The facet keys in the reader's saved order, with any key that order doesn't
 * name put back at its **default** position — so a saved order stays valid as
 * facet keys are added or removed across versions.
 *
 * Default position, not the end: a key added to {@link FACET_KEYS} in the middle
 * belongs in the middle for everyone, and a reader who once dragged a group
 * around should not be the only one who finds the new group at the bottom. A
 * missing key goes after the last of its default predecessors the saved order
 * still holds, and at the front when it holds none of them.
 */
export function orderFacetKeys(saved: readonly string[] | undefined): FacetKey[] {
  if (!saved || saved.length === 0)
    return [...FACET_KEYS]
  const known = new Set<string>(FACET_KEYS)
  const seen = new Set<FacetKey>()
  const ordered: FacetKey[] = []
  for (const key of saved) {
    if (known.has(key) && !seen.has(key as FacetKey)) {
      ordered.push(key as FacetKey)
      seen.add(key as FacetKey)
    }
  }
  for (const [at, key] of FACET_KEYS.entries()) {
    if (seen.has(key))
      continue
    let insertAt = 0
    for (const before of FACET_KEYS.slice(0, at)) {
      const found = ordered.indexOf(before)
      if (found !== -1)
        insertAt = Math.max(insertAt, found + 1)
    }
    ordered.splice(insertAt, 0, key)
    seen.add(key)
  }
  return ordered
}

export type SortKey
  = | 'marked'
    | 'title'
    | 'author'
    | 'updated'
    | 'words'
    | 'kudos'
    | 'kudosPct'
    | 'hits'
    | 'comments'
    | 'bookmarks'
    | 'score'

export const SORT_LABELS: Record<SortKey, string> = {
  marked: 'Date marked for later',
  title: 'Title',
  author: 'Author',
  updated: 'Date updated',
  words: 'Word count',
  kudos: 'Kudos',
  kudosPct: 'Kudos %',
  hits: 'Hits',
  comments: 'Comments',
  bookmarks: 'Bookmarks',
  score: 'Score',
}

/** The `status` facet's value for a work its author hasn't marked complete. */
export const WIP_VALUE = 'Work in Progress'

/**
 * The `status` facet's value for a work carrying no verdict — nothing in the
 * `read` trigger group. Its own value rather than an absence, so it can be
 * included ("only what I haven't read") and excluded ("only what I have") like
 * any other.
 */
export const UNREAD = 'Unread'

/** The `status` facet's value for a work whose text is in the cache. */
export const CACHED = 'Cached'

/** The `status` facet's value for a work AO3 has deleted that the list keeps ({@link Work.deleted}). */
export const DELETED = 'Deleted'

/**
 * The `status` facet's values that say what state the work itself is in, rather
 * than what the reader has done with it: in progress, its text cached, deleted
 * from AO3.
 */
export function ownStatuses(work: Pick<Work, 'complete' | 'deleted'>, cached: boolean): string[] {
  const values: string[] = []
  if (!work.complete)
    values.push(WIP_VALUE)
  if (cached)
    values.push(CACHED)
  if (work.deleted)
    values.push(DELETED)
  return values
}

/** The tag list each tag type fills in a {@link TagView}, in the order AO3 lists them. */
const TAG_VIEW_FIELDS: [keyof TagView, TagType][] = [
  ['fandoms', TagType.Fandom],
  ['warnings', TagType.ArchiveWarning],
  ['relationships', TagType.Relationship],
  ['characters', TagType.Character],
  ['freeforms', TagType.Freeform],
]

/** A work's tags as the view reads them: with the tag sets applied when the host stamped them so, else its own. */
export function tagsOf(work: Work): TagView {
  return work.tagView ?? work
}

/**
 * A work's tags with the reader's tag sets applied, or undefined when there are
 * none. An added tag lands in the list of the type it takes on the work.
 */
export function tagSetView(work: TagView, index: TagSetIndex | null): TagView | undefined {
  if (!index)
    return undefined
  const tags = TAG_VIEW_FIELDS.flatMap(([field, type]) => work[field].map(name => ({ name, type })))
  const view: TagView = { fandoms: [], warnings: [], relationships: [], characters: [], freeforms: [] }
  for (const tag of applyTagSets(tags, index)) {
    const field = TAG_VIEW_FIELDS.find(([, type]) => type === tag.type)?.[0] ?? 'freeforms'
    view[field].push(tag.name)
  }
  return view
}

export function facetValues(work: Work, key: FacetKey): string[] {
  switch (key) {
    // Precomputed by the host, not derived here: a work's statuses depend on the
    // mark table, on the Marked for Later index and on what day it is, none of
    // which belongs in a pure engine. A work the host never stamped falls back
    // to Ready when it is complete — an untracked work on your to-read list is
    // exactly that, with nothing standing between you and reading it — beside
    // what the work says of itself.
    case 'status': return work.statuses ?? [...(work.complete ? ['Ready'] : []), ...ownStatuses(work, false)]
    // Which of the reader's own lists turned this work up — stamped by the host
    // for a view assembled from several queries at once, and absent everywhere
    // else, so the group has no values and the sidebar leaves it out.
    case 'source': return work.sources ?? []
    case 'rating': return work.rating ? [work.rating] : []
    case 'warnings': return tagsOf(work).warnings
    case 'categories': return work.categories
    case 'fandoms': return tagsOf(work).fandoms
    case 'relationships': return tagsOf(work).relationships
    case 'characters': return tagsOf(work).characters
    case 'freeforms': return tagsOf(work).freeforms
    case 'language': return work.language ? [work.language] : []
  }
}

/**
 * Read the `status` facet's selection of {@link WIP_VALUE} as the one choice
 * AO3's own Completion Status filter offers: complete works only (works in
 * progress excluded), works in progress only (required, or the one value
 * included), or (null) either. Works in progress included beside other values
 * is "these or those", which narrows to neither side.
 */
export function completionOf(sel: FacetSelection): Completion | null {
  const excluded = sel.exclude.has(WIP_VALUE)
  const required = sel.require.has(WIP_VALUE)
  if (excluded)
    return required ? null : 'complete'
  if (required || (sel.include.size === 1 && sel.include.has(WIP_VALUE)))
    return 'incomplete'
  return null
}

/**
 * Write `completion` into a `status` selection, replacing whatever it said of
 * {@link WIP_VALUE} and leaving its other values alone: complete only excludes
 * works in progress, in progress only requires them, and null lets both through.
 */
export function selectCompletion(sel: FacetSelection, completion: Completion | null): void {
  sel.include.delete(WIP_VALUE)
  sel.exclude.delete(WIP_VALUE)
  sel.require.delete(WIP_VALUE)
  if (completion === 'complete')
    sel.exclude.add(WIP_VALUE)
  else if (completion === 'incomplete')
    sel.require.add(WIP_VALUE)
}

/**
 * One value in one facet group — the pair a caller needs to name a single facet
 * row. Used to hand the view a set of selections worked out elsewhere (the
 * exclusions the reader's hide rules imply; see `searchView/hidden.ts`).
 */
export interface FacetValueRef {
  key: FacetKey
  value: string
}

export interface FacetSelection {
  /** OR within the group: a work matches if it has any included value. */
  include: Set<string>
  /** Drops a work that has any excluded value (exclude wins). */
  exclude: Set<string>
  /** AND within the group: a work matches only if it has every required value. */
  require: Set<string>
}

/** The three ways a value can be selected in a facet group. */
export type FacetDir = 'include' | 'exclude' | 'require'

/**
 * The view's numeric range filters: word count, kudos as a percentage of hits,
 * and the score the reader's rules give a work. Each has an inclusive
 * `<key>Min` and `<key>Max` in {@link FilterState}, either of them open (null).
 */
export const RANGE_KEYS = ['words', 'kudosPct', 'score'] as const
export type RangeKey = typeof RANGE_KEYS[number]

export interface FilterState {
  text: string
  facets: Record<FacetKey, FacetSelection>
  wordsMin: number | null
  wordsMax: number | null
  /** A percentage, to two decimal places. */
  kudosPctMin: number | null
  kudosPctMax: number | null
  /** Whole numbers, of either sign. */
  scoreMin: number | null
  scoreMax: number | null
  sort: SortKey
  dir: 'asc' | 'desc'
}

/** A range's two bounds in a {@link FilterState}: `[min, max]`. */
export function rangeOf(f: FilterState, key: RangeKey): [number | null, number | null] {
  return [f[`${key}Min`], f[`${key}Max`]]
}

/** Set a range's two bounds in a {@link FilterState}. */
export function setRange(f: FilterState, key: RangeKey, [min, max]: readonly [number | null, number | null]): void {
  f[`${key}Min`] = min
  f[`${key}Max`] = max
}

/** A number to two decimal places, as a kudos % bound is kept. */
export function toHundredths(value: number): number {
  return Math.round(value * 100) / 100
}

/**
 * What a range box's text bounds its range at, or null when it is empty or not
 * a number: a word count is a whole, non-negative number (its thousands
 * separators ignored), a kudos % a non-negative one kept to two decimal places,
 * and a score a whole number of either sign.
 */
export function parseRangeBound(key: RangeKey, value: string): number | null {
  if (key === 'words') {
    const digits = value.replace(/\D/g, '')
    return digits === '' ? null : Number(digits)
  }
  const n = value.trim() === '' ? Number.NaN : Number(value)
  if (!Number.isFinite(n))
    return null
  if (key === 'score')
    return Math.round(n)
  return n < 0 ? null : toHundredths(n)
}

export function emptyFilterState(): FilterState {
  const facets = {} as Record<FacetKey, FacetSelection>
  for (const key of FACET_KEYS)
    facets[key] = { include: new Set(), exclude: new Set(), require: new Set() }
  return {
    text: '',
    facets,
    wordsMin: null,
    wordsMax: null,
    kudosPctMin: null,
    kudosPctMax: null,
    scoreMin: null,
    scoreMax: null,
    sort: 'marked',
    dir: 'asc',
  }
}

/** Deep copy of a filter state (cloning the per-facet Sets), for snapshot/restore. */
export function cloneFilterState(f: FilterState): FilterState {
  const facets = {} as Record<FacetKey, FacetSelection>
  for (const key of FACET_KEYS) {
    facets[key] = {
      include: new Set(f.facets[key].include),
      exclude: new Set(f.facets[key].exclude),
      require: new Set(f.facets[key].require),
    }
  }
  return { ...f, facets }
}

/**
 * Facet groups whose selections describe how the reader is looking at a view,
 * never what the view is a search *for*, so they are no part of a filter kept
 * beyond it (a tracked list's):
 *
 * - **Status** depends on the reader's marks and on what day it is, and a list's
 *   review already leaves out the works the reader has dealt with — all but its
 *   completion choice ({@link completionOf}), which says what the works are;
 * - **List source** only exists in the review, which is assembled *from* lists.
 */
export const VIEW_ONLY_KEYS: readonly FacetKey[] = ['status', 'source']

/** How a view names one selected value in its bookkeeping: `key:value`. */
export function facetValueKey(key: FacetKey, value: string): string {
  return `${key}:${value}`
}

/**
 * The part of a view's filter the reader dialled in themselves.
 *
 * A view writes the exclusions the reader's hide rules imply into the same
 * selections the reader edits, so that the works they cover never reach a page.
 * Those are taken back out here — `auto` names them, as {@link facetValueKey}s —
 * because they belong to the rules rather than to this search: the rules apply
 * wherever the works turn up anyway, and freezing today's into a saved filter
 * would stop tomorrow's rule change from reaching it. The one exception is an
 * exclusion the reader lifted and then put back by hand (`released` names every
 * one they lifted): what is excluded now is their doing, not the rule's.
 *
 * The {@link VIEW_ONLY_KEYS} groups come back empty but for the status group's
 * completion choice. Sort and direction are carried over untouched; they are
 * layout, and nothing that reads a filter as a filter looks at them.
 */
export function readerFilter(f: FilterState, auto: ReadonlySet<string>, released: ReadonlySet<string>): FilterState {
  const out = cloneFilterState(f)
  for (const key of VIEW_ONLY_KEYS)
    out.facets[key] = { include: new Set(), exclude: new Set(), require: new Set() }
  selectCompletion(out.facets.status, completionOf(f.facets.status))
  for (const key of FACET_KEYS) {
    const excluded = out.facets[key].exclude
    for (const value of [...excluded]) {
      const id = facetValueKey(key, value)
      if (auto.has(id) && !released.has(id))
        excluded.delete(value)
    }
  }
  return out
}

// A work's searchable text never changes, so build it once and cache it. Keyed
// by the work object, so it's dropped automatically when works are replaced.
/** Each work's haystack, with the tag view it was built from. */
const haystackCache = new WeakMap<Work, { tags: TagView, hay: string }>()

/**
 * Folded text blob a free-text query is matched against. Each field's runs of
 * whitespace are one space, so a phrase reads across a summary's line breaks;
 * the fields are kept apart by a newline, which no phrase holds.
 */
function haystack(work: Work): string {
  const tags = tagsOf(work)
  const cached = haystackCache.get(work)
  if (cached?.tags === tags)
    return cached.hay
  const hay = foldText([
    work.title,
    ...work.authors.map(a => a.text),
    work.summaryText,
    ...tags.fandoms,
    ...tags.relationships,
    ...tags.characters,
    ...tags.freeforms,
    ...tags.warnings,
    ...work.categories,
    work.rating ?? '',
    work.language ?? '',
  ].map(field => field.replace(/\s+/g, ' ')).join(' \n '))
  haystackCache.set(work, { tags, hay })
  return hay
}

// A filter is matched against every work in turn, so the last text read is kept.
let parsedText = ''
let parsedQuery: TextQuery | null = null

function textQueryOf(f: FilterState): TextQuery | null {
  if (f.text !== parsedText) {
    parsedText = f.text
    parsedQuery = parseTextQuery(f.text)
  }
  return parsedQuery
}

/**
 * How a work stands against a bound of each range: negative below it, zero at
 * it, positive above it. A work's kudos % is compared in whole numbers (kudos ×
 * 10,000 against the bound's hundredths × hits), so 21 kudos in 400 hits sits
 * exactly at 5.25. A work with no hits is at 0 %, and one never scored at 0,
 * as each sorts.
 */
const RANGE_COMPARE: Record<RangeKey, (work: Work, bound: number) => number> = {
  words: (work, bound) => work.words - bound,
  kudosPct: (work, bound) => (work.hits > 0 ? work.kudos * 10000 - Math.round(bound * 100) * work.hits : -bound),
  score: (work, bound) => (work.score ?? 0) - bound,
}

/** Whether a work is inside every range of the filter, each bound inclusive. */
function withinRanges(work: Work, f: FilterState): boolean {
  for (const key of RANGE_KEYS) {
    const [min, max] = rangeOf(f, key)
    const compare = RANGE_COMPARE[key]
    if ((min !== null && compare(work, min) < 0) || (max !== null && compare(work, max) > 0))
      return false
  }
  return true
}

/**
 * Whether a work passes the filter. Semantics: within a facet group *included*
 * values are OR'd while *required* values are AND'd (the work must carry every
 * one); across groups they're AND'd; an excluded value anywhere drops the work
 * (exclude wins). Free text is a query in the language `parseTextQuery` reads.
 *
 * `ignoreKey` skips one facet group's selections — used to compute drill-down
 * counts for that group (each value's count over works passing every *other*
 * filter, i.e. "how many you'd see if you also picked this value").
 */
export function matches(work: Work, f: FilterState, ignoreKey?: FacetKey): boolean {
  if (!withinRanges(work, f))
    return false

  const query = textQueryOf(f)
  if (query && !queryMatches(query, haystack(work)))
    return false

  for (const key of FACET_KEYS) {
    if (key === ignoreKey)
      continue
    const sel = f.facets[key]
    if (sel.include.size === 0 && sel.exclude.size === 0 && sel.require.size === 0)
      continue
    const values = facetValues(work, key)
    if (sel.exclude.size && values.some(v => sel.exclude.has(v)))
      return false
    if (sel.include.size && !values.some(v => sel.include.has(v)))
      return false
    if (sel.require.size && ![...sel.require].every(v => values.includes(v)))
      return false
  }

  return true
}

const collator = new Intl.Collator(undefined, { sensitivity: 'base', numeric: true })

/** Kudos-to-hits ratio; 0 when a work has no hits (mirrors the blurb's Stats display). */
function kudosRatio(w: Work): number {
  return w.hits > 0 ? w.kudos / w.hits : 0
}

function compareKey(a: Work, b: Work, sort: SortKey): number {
  switch (sort) {
    case 'marked': return a.markedOrder - b.markedOrder
    case 'title': return collator.compare(a.title, b.title)
    case 'author': return collator.compare(a.authors[0]?.text ?? '', b.authors[0]?.text ?? '')
    case 'updated': return a.dateUpdated - b.dateUpdated
    case 'words': return a.words - b.words
    case 'kudos': return a.kudos - b.kudos
    // Kudos as a share of hits (kudos/hits); no hits ⇒ 0, so unread works sort last.
    case 'kudosPct': return kudosRatio(a) - kudosRatio(b)
    case 'hits': return a.hits - b.hits
    case 'comments': return a.comments - b.comments
    case 'bookmarks': return a.bookmarks - b.bookmarks
    // Stamped by the host from the reader's rules; a work it never scored counts as 0.
    case 'score': return (a.score ?? 0) - (b.score ?? 0)
  }
}

export function sortWorks(works: Work[], sort: SortKey, dir: 'asc' | 'desc'): Work[] {
  const sign = dir === 'desc' ? -1 : 1
  // markedOrder is a stable tiebreaker so equal keys keep list order.
  return [...works].sort((a, b) => sign * (compareKey(a, b, sort) || a.markedOrder - b.markedOrder))
}

export function applyFilters(works: Work[], f: FilterState): Work[] {
  return sortWorks(works.filter(w => matches(w, f)), f.sort, f.dir)
}

export interface FacetValueCount {
  value: string
  count: number
}

/** Drill-down counts: per facet, a `value → count` map. */
export type FacetCounts = Record<FacetKey, Map<string, number>>

function countFacet(works: Work[], key: FacetKey): FacetValueCount[] {
  const counts = new Map<string, number>()
  for (const work of works) {
    for (const value of facetValues(work, key))
      counts.set(value, (counts.get(value) ?? 0) + 1)
  }
  return [...counts.entries()]
    .map(([value, count]) => ({ value, count }))
    .sort((a, b) => b.count - a.count || collator.compare(a.value, b.value))
}

/** Per-facet value→count list, sorted by count desc then name, over the full set. */
export function buildFacets(works: Work[]): Record<FacetKey, FacetValueCount[]> {
  const result = {} as Record<FacetKey, FacetValueCount[]>
  for (const key of FACET_KEYS)
    result[key] = countFacet(works, key)
  return result
}

/**
 * Per-facet counts reflecting the current filter. Each group is counted over the
 * works passing every *other* active filter (drill-down faceting), so a value's
 * count reads as "results you'd get if you also picked this". Returns a flat
 * `value → count` map per key for cheap lookup; the view keeps its own row order.
 */
export function buildFilteredFacets(works: Work[], f: FilterState): FacetCounts {
  const result = {} as FacetCounts
  for (const key of FACET_KEYS) {
    const pool = works.filter(w => matches(w, f, key))
    result[key] = new Map(countFacet(pool, key).map(({ value, count }) => [value, count]))
  }
  return result
}

export interface ViewComputation {
  /** Works passing the full filter (unordered — the view sorts separately). */
  visible: Set<Work>
  /** Drill-down facet counts (equivalent to {@link buildFilteredFacets}). */
  facetCounts: FacetCounts
  /**
   * Per-facet `value → count` over the *currently visible* works only — i.e. how
   * many results would remain if you additionally required that value. Unlike
   * {@link facetCounts} this respects the value's own group selection.
   */
  resultCounts: FacetCounts
}

/**
 * Single-pass filter + drill-down faceting for the live view. Equivalent to
 * `applyFilters` (as a set) plus `buildFilteredFacets`, but computed together in
 * one O(works × facets) sweep instead of re-filtering once per facet, with the
 * text haystack cached — this is the hot path on every keystroke.
 *
 * The drill-down trick: a work passing every filter contributes to *all* groups'
 * counts; a work failing exactly one group contributes only to that group's
 * counts (it's what you'd gain by relaxing that group); a work failing two or
 * more contributes nowhere. That reproduces "count over works passing every
 * other filter" without a separate pass per group.
 */
export function computeView(works: Work[], f: FilterState): ViewComputation {
  const query = textQueryOf(f)
  // Only groups with a selection actually constrain matching.
  const activeKeys = FACET_KEYS.filter(k =>
    f.facets[k].include.size > 0 || f.facets[k].exclude.size > 0 || f.facets[k].require.size > 0,
  )

  const facetCounts = {} as FacetCounts
  const resultCounts = {} as FacetCounts
  for (const key of FACET_KEYS) {
    facetCounts[key] = new Map<string, number>()
    resultCounts[key] = new Map<string, number>()
  }
  const visible = new Set<Work>()

  const bump = (counts: FacetCounts, key: FacetKey, work: Work): void => {
    const map = counts[key]
    for (const value of facetValues(work, key))
      map.set(value, (map.get(value) ?? 0) + 1)
  }

  for (const work of works) {
    if (!withinRanges(work, f))
      continue
    if (query && !queryMatches(query, haystack(work)))
      continue

    let failKey: FacetKey | null = null
    let failCount = 0
    for (const key of activeKeys) {
      const sel = f.facets[key]
      const values = facetValues(work, key)
      const excluded = sel.exclude.size > 0 && values.some(v => sel.exclude.has(v))
      const included = sel.include.size === 0 || values.some(v => sel.include.has(v))
      const required = sel.require.size === 0 || [...sel.require].every(v => values.includes(v))
      if (excluded || !included || !required) {
        if (++failCount > 1)
          break
        failKey = key
      }
    }

    if (failCount === 0) {
      visible.add(work)
      for (const key of FACET_KEYS) {
        // Drill-down counts (every group) and result counts both gain a fully
        // matching work; result counts track only the visible set.
        bump(facetCounts, key, work)
        bump(resultCounts, key, work)
      }
    }
    else if (failCount === 1 && failKey) {
      bump(facetCounts, failKey, work)
    }
  }

  return { visible, facetCounts, resultCounts }
}

/** Why a work kept a slot it no longer earns — what its reason line has to say. */
export type StableDrop
  /** The reader's rules or marks now take it out of the listing. */
  = | 'hidden'
    /** It still is a result, but the filter as it stands no longer passes it. */
    | 'filtered'
    /** The source has taken it out of the list ({@link StableLayoutOptions.gone}). */
    | 'gone'

/** Where every work sits, and which of them are only holding their place. */
export interface StableLayout {
  /** The works to page over, in the order the pages are cut from. */
  ordered: Work[]
  /** Those of {@link ordered} that are drawn collapsed, and why. */
  dropped: Map<Work, StableDrop>
}

/** What else {@link layoutStablePages} needs to know. */
export interface StableLayoutOptions {
  /**
   * Ids of works the source has taken out of the list while the reader was in
   * it. One the order holds keeps its slot, drawn as gone; one it doesn't is
   * left out.
   */
  gone?: ReadonlySet<string>
  /** The first slot of the page on screen: a newcomer never goes before it. */
  pageStart?: number
}

/**
 * Lay the pages out from a remembered order instead of from what passes the
 * filter right now, so that nothing the reader is part-way through paging can
 * move under them.
 *
 * Recomputing the layout is the obvious thing and the wrong one for a list being
 * worked through item by item. Anything that takes one work out of the results
 * mid-pass — a mark that hides works, a rule added from a context menu, a status
 * a live facet filter no longer admits — shortens the list, and every work after
 * it slides back a slot. The work that was first on the next page lands on the
 * page just read, and is never seen. Freezing the order costs a stale slot;
 * recomputing it costs works.
 *
 * `order` names works by id, in page order, as they stood when the reader last
 * said what they wanted. Given today's `visible` set and every work in today's
 * sort order:
 *
 * - a work named by `order` keeps its slot, whether or not it still passes — one
 *   that doesn't is reported in {@link StableLayout.dropped} for the caller to
 *   draw collapsed, with the reason: `gone` for one the source took out
 *   ({@link StableLayoutOptions.gone}), else {@link Work.hidden} /
 *   {@link Work.filtered} (a rule or a mark), else the filter;
 * - an id `order` names that no work answers to any more is simply gone: its
 *   slot goes with it, since there is nothing left to hold it;
 * - a work that passes now and `order` has never heard of — one the source has
 *   just added — goes where the sort puts it among the works held, unless that
 *   is on a page before the one on screen ({@link StableLayoutOptions.pageStart}).
 *   Then it goes first on the page on screen, so no page the reader has been
 *   through changes and the work is still seen. Every work after it moves on a
 *   slot, which at worst shows one again on the next page.
 */
export function layoutStablePages(
  order: readonly string[],
  sorted: readonly Work[],
  visible: ReadonlySet<Work>,
  options: StableLayoutOptions = {},
): StableLayout {
  const gone = options.gone
  const pageStart = Math.max(0, options.pageStart ?? 0)
  const byId = new Map<string, Work>()
  const rank = new Map<Work, number>()
  for (const work of sorted) {
    if (!byId.has(work.workId))
      byId.set(work.workId, work)
    if (!rank.has(work))
      rank.set(work, rank.size)
  }
  const ordered: Work[] = []
  const dropped = new Map<Work, StableDrop>()
  const placed = new Set<Work>()
  for (const id of order) {
    const work = byId.get(id)
    // A repeated id claims one slot, not two.
    if (!work || placed.has(work))
      continue
    placed.add(work)
    ordered.push(work)
    if (gone?.has(id))
      dropped.set(work, 'gone')
    else if (!visible.has(work))
      dropped.set(work, work.hidden || work.filtered ? 'hidden' : 'filtered')
  }
  // Newcomers that land before the page on screen go first on it, in the order
  // they arrive, which is sort order.
  let firstFree = pageStart
  for (const work of sorted) {
    if (!visible.has(work) || placed.has(work) || gone?.has(work.workId))
      continue
    placed.add(work)
    const after = rank.get(work)!
    let at = ordered.findIndex(held => rank.get(held)! > after)
    if (at === -1)
      at = ordered.length
    if (at < firstFree)
      at = Math.min(firstFree++, ordered.length)
    ordered.splice(at, 0, work)
  }
  return { ordered, dropped }
}
