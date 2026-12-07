import type { Options } from '#common'
import type { UnitClass } from '#content_script/Unit.js'

import { ruleMatchesTag } from '#common'
import { pruneDetachedTriggers } from '#content_script/contextTrigger.js'
import { FACET_TAG_TYPES } from '#content_script/filterTarget.js'
import { VIEW_OWNER } from '#content_script/Unit.js'
import { ApplyTagSets, undoTagSets } from '#content_script/units/ApplyTagSets.ts'
import { CacheStateButton } from '#content_script/units/CacheStateButton.tsx'
import { CompletionToolbar } from '#content_script/units/CompletionToolbar.tsx'
import { FandomToolbar } from '#content_script/units/FandomToolbar.tsx'
import { FilterSeriesToolbar, FilterWorkToolbar } from '#content_script/units/FilterEntityToolbars.tsx'
import { HideAuthorToolbar } from '#content_script/units/HideAuthorToolbar.tsx'
import { HideFilters } from '#content_script/units/HideFilters.ts'
import { collapseBlurb, HideWorks } from '#content_script/units/HideWorks.tsx'
import { HighlightAuthors } from '#content_script/units/HighlightAuthors.ts'
import { HighlightSeries, HighlightWorks } from '#content_script/units/HighlightEntities.ts'
import { HighlightTags } from '#content_script/units/HighlightTags.ts'
import { RequiredTagsToolbar } from '#content_script/units/RequiredTagsToolbar.tsx'
import { Stats } from '#content_script/units/Stats/Stats.ts'
import { TagToolbar } from '#content_script/units/TagToolbar.tsx'
import { WordCountToolbar } from '#content_script/units/WordCountToolbar.tsx'

import type { FacetKey } from './engine.ts'

/**
 * Per-blurb enhancements — units that decide one blurb's fate from that blurb
 * alone. Safe to run lazily, one at a time, as pages are shown. HideWorks
 * collapses the works the reader's rules collapse (first, as on a native
 * listing, so the rest decorate what it leaves — the works a rule *hides* never
 * reach a page at all; see {@link file://./hidden.ts}), after ApplyTagSets
 * has applied the tag sets to its tags; Stats adds the kudos/hits
 * ratio, reading time and thousands separators; the highlight units colour
 * favourite tags/authors/works/series, and HideFilters takes the muted ones out
 * of each blurb's tag list. CacheStateButton goes first, so the blurb it copies
 * to keep on a press is the one before any of the others decorated it.
 *
 * The view mounts every blurb but decorates each at most once (see its
 * `decorated` set), which is what keeps HideWorks — the one unit here that
 * rewrites a blurb rather than adding to it — from wrapping the same work twice.
 */
const BLURB_UNITS = [CacheStateButton, ApplyTagSets, HideWorks, Stats, HighlightTags, HideFilters, HighlightAuthors, HighlightWorks, HighlightSeries] as UnitClass[]

/**
 * Context-menu toolbars — units that keep a shared registry of every decorated
 * link (each `ready()` resets it) and match `.blurb`-scoped selectors. They must
 * run once over the whole results container, not per blurb. Their menus open on
 * right-click / long-press (and the indicators they add open on click).
 */
const CONTAINER_UNITS = [TagToolbar, RequiredTagsToolbar, FandomToolbar, HideAuthorToolbar, FilterWorkToolbar, FilterSeriesToolbar, WordCountToolbar, CompletionToolbar] as UnitClass[]

/** The units whose drawing a view repeats on its own blurbs and container: a view's unit re-runs with them. */
export const VIEW_UNITS: readonly UnitClass[] = [...BLURB_UNITS, ...CONTAINER_UNITS]

function runUnit(U: UnitClass, options: Options, root: ParentNode): void {
  const unit = new U(options, root)
  if (unit.enabled)
    void unit.ready().catch(err => console.error('[searchView] blurb decoration failed', err))
}

/**
 * Apply the per-blurb enhancements to one freshly mounted blurb. Called the first
 * time a blurb is shown, so a large list only decorates what's actually viewed.
 *
 * `hidesNothing` leaves HideWorks out: a list the reader built themselves is
 * shown as they built it, and nothing in it is collapsed to a reason line. The
 * other half of that decision — the works a rule would have taken away outright
 * — is {@link file://./hidden.ts}, which has to run over the whole set.
 */
export function decorateBlurb(blurb: HTMLElement, options: Options, opts: { hidesNothing?: boolean } = {}): void {
  const units = opts.hidesNothing ? BLURB_UNITS.filter(U => U !== HideWorks) : BLURB_UNITS
  for (const U of units)
    runUnit(U, options, blurb)
}

/**
 * Wire the context-menu toolbars over the whole results container. Run once per
 * (re-)mount: each toolbar resets its link registry and scans the container. The
 * triggers registry is pruned first to release any from a previous render.
 */
export function decorateContainer(root: HTMLElement, options: Options): void {
  pruneDetachedTriggers()
  for (const U of CONTAINER_UNITS)
    runUnit(U, options, root)
}

/**
 * Give a work's own page, drawn away from AO3, the menu its title has on AO3:
 * the rules, the marks and the rest of the work menu. Run again over the same
 * page, it hangs the menu on the title it finds and reuses the indicator
 * already beside it.
 */
export function decorateWorkTitle(root: HTMLElement, options: Options): void {
  pruneDetachedTriggers()
  runUnit(FilterWorkToolbar, options, root)
}

/**
 * Show a work's own page, drawn away from AO3, with the reader's tag sets
 * applied to its tag list, as AO3's work pages are. Run again over the same
 * page, it starts from the tags AO3 drew, which is all it shows while the sets
 * are off or the reader shows the original tags.
 */
export function decorateWorkTags(root: HTMLElement, options: Options): void {
  undoTagSets(root)
  runUnit(ApplyTagSets, options, root)
}

/**
 * Draw one blurb as a work that is only holding its slot: the reason line and
 * "Show" button a rule-hidden work gets, over the same markup and the same
 * styles, so a frozen page layout ({@link file://./view.tsx}'s `stablePages`)
 * doesn't introduce a second way for a work to look set aside.
 *
 * Here rather than in the view because the markup belongs to HideWorks, and the
 * view is meant to know nothing about the units decorating its blurbs.
 */
export function collapseWork(blurb: HTMLElement, reason: string): void {
  collapseBlurb(blurb, reason, VIEW_OWNER)
}

/**
 * Build the view's `hideFacetValue` predicate from the user's `'hideFilter'` tag
 * rules — the search view's answer to the native sidebar rows HideFilters hides.
 * Returns undefined when no such rule applies, so the view skips the check
 * entirely.
 */
export function makeFacetHider(options: Pick<Options, 'rules'>): ((key: FacetKey, value: string) => boolean) | undefined {
  const { enabled, filters } = options.rules
  const hidden = enabled ? filters.filter(f => f.behavior === 'hideFilter') : []
  if (hidden.length === 0)
    return undefined
  return (key, value) => {
    const type = FACET_TAG_TYPES[key]
    return type !== undefined && hidden.some(f => ruleMatchesTag(f, { name: value, type }))
  }
}
