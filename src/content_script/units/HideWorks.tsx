import MdiEyeOff from '~icons/mdi/eye-off.jsx'
import MdiEye from '~icons/mdi/eye.jsx'
import MdiMinusCircle from '~icons/mdi/minus-circle.jsx'

import type { HideMode, MarkId, Options, ProgressSource, Rule, TagSetIndex } from '#common'
import type { FilterTarget } from '#content_script/filterTarget.js'

import { ADDON_CLASS, ANONYMOUS_AUTHOR, describeProgress, findProgress, hiddenByMarks, hiddenLabel, hidesMarkedForLaterOn, markHideMode, markHidePriority, markHidesResults, markLabel, marksHideAnything, MAX_PRIORITY, parseUser, progressSources, readiness, ruleAffectsWorks, ruleDescription, ruleHideMode, rulePriority, rulesMatchingBlurb, ruleSubject, SAVED_MARK, tagSetIndexFor, TagType, tagUrlFromName, todayEpochDays, withTagSets } from '#common'
import { type Blurb, type BlurbTag, getBlurb, knownBlurb } from '#content_script/blurb.js'
import { attachPopoverTrigger, clearMenuTriggers } from '#content_script/contextTrigger.js'
import {
  loadFandomIdLookup,
  resetFilterSidebarCaches,
} from '#content_script/filterSidebar.js'
import {
  facetForTagType,
  filterTargetFor,
  nativeTargetForTag,
  onFilterTargetChange,
  withArchiveNames,
} from '#content_script/filterTarget.js'
import { loadMarkedForLaterIndex } from '#content_script/markedForLaterIndex.js'
import { markIcon } from '#content_script/markIcons.js'
import { forgetOverruled, type OverruledRule, recordOverruled } from '#content_script/overruled.ts'
import { describeRemoval } from '#content_script/removalLog.js'
import { recordRuleTiming } from '#content_script/ruleTiming.ts'
import { HOST } from '#content_script/searchView/classes.ts'
import { stampOwner, sweepOwned, unitReading } from '#content_script/Unit.js'
import { refreshFilterToolbar } from '#content_script/units/FilterToolbar.tsx'
import React from '#dom'

import { ApplyTagSets } from './ApplyTagSets.ts'
import { CacheStateButton } from './CacheStateButton.tsx'
import { CacheWorkPage } from './CacheWorkPage.ts'
import { KeepMarkedForLater } from './KeepMarkedForLater.ts'
import { UpdateWorkBlurb } from './UpdateWorkBlurb.ts'

const BLURB_WRAPPER_CLASS = `${ADDON_CLASS}--hide-works--wrapper`
const REASONS_CLASS = `${ADDON_CLASS}--hide-works--reasons`
const LABEL_CLASS = `${ADDON_CLASS}--hide-works--reason-label`
const REASON_ICON_CLASS = `${ADDON_CLASS}--hide-works--reason-icon`
const VALUE_CLASS = `${ADDON_CLASS}--hide-works--reason-value`
const DECISIVE_CLASS = `${VALUE_CLASS}--decisive`
const EXCLUDE_CLASS = `${ADDON_CLASS}--hide-works--exclude`
const EXCLUDE_ACTIVE_CLASS = `${ADDON_CLASS}--hide-works--exclude-active`

/**
 * The value an inline "exclude" button excludes, and the tag type that decides
 * where it lands — the search view's matching facet when the blurb is inside
 * one, else the sidebar field/checkbox AO3 filters that type with. See
 * {@link file://../filterTarget.tsx}.
 */
export interface ExcludeTarget {
  name: string
  type?: TagType
  /** The tag's own page, so an unknown fandom's id can be fetched on demand. */
  href?: string
}

interface ReasonItem {
  /** The actual matched value (tag/fandom/author) to display. */
  value: string
  /**
   * Human description of the rule that matched, shown on hover (and as the
   * primary text when "show matched values" is off).
   */
  rule: string
  /** If set, an inline exclude button is offered for this value. */
  exclude?: ExcludeTarget
  /** Icon shown before this reason's group label. */
  icon?: () => Node
  /**
   * This reason outranked another the line lists: it is the strongest of them,
   * the one that settled how the work goes. Never set when every listed reason
   * ties, including when there is only one.
   */
  decisive?: boolean
}

/** Reason items grouped by display label, e.g. `Relationship` -> [items]. */
type HideReasons = Record<string, ReasonItem[]>

/**
 * Which categories of rule contributed to hiding a work. Recorded on the blurb
 * (as `data-ao3e-hidden-by`) so the floating filter toolbar can reveal just the
 * works hidden by, say, tag rules.
 */
type HideKind = 'tags' | 'authors' | 'crossovers' | 'works' | 'series' | 'marks' | 'later'

/**
 * One reason a work might be hidden, before the priority contest is settled.
 * Reasons that lose to a higher-priority "always show" never reach the reader —
 * saying a work is hidden by a rule that was overruled would be a lie.
 */
interface HideCandidate {
  label: string
  item: ReasonItem
  kind: HideKind
  /**
   * The rule that asked for this, when a rule did. Absent for the hides that are
   * not rules at all (crossover, marks, Marked for Later), which is how
   * {@link HideVerdict.excludes} tells a reason it can hand to a search filter
   * from one it can only apply itself.
   */
  rule?: Rule
  /**
   * The rule's effective priority. The crossover filter, a setting about the
   * listing rather than a claim about the work, sits at 0. Mark-hiding carries
   * {@link WorkMarks.hidePriority} so it can be weighed against the rules, and
   * Marked for Later sits at the top of the scale.
   */
  priority: number
  /**
   * No "always show" overrules it. Marked for Later's: these listings are
   * searched for works to put on that list, and a work already on it can't go
   * on it again, however much a rule likes it.
   */
  absolute?: boolean
  /**
   * What this reason asks for: the work gone, or collapsed to its reason line.
   * A rule says so itself, mark-hiding from {@link WorkMarks.hideMode}, and the
   * rest from {@link Options.hideShowReason}.
   */
  mode: HideMode
}

/**
 * One reason a work was *hidden* outright, as something a search filter might be
 * able to take over — which is what `autoExcludeHidden` needs to know before it
 * narrows the search itself (see {@link file://./AutoExcludeHidden.ts}).
 *
 * `target` is null for a reason no filter can express — an author, work or
 * series rule — so a caller can tell "every reason this work is gone could be
 * handed to the filter" from "some of it could". `rule` is absent for the hides
 * that aren't rules (marks, crossovers, Marked for Later), which are never handed over:
 * they are the reader's own bookkeeping, not a property of the works AO3 would
 * be asked to leave out. `priority` is the reason's weight in the contest, which
 * decides whether the option may hand it over at all (`excludesFromSearch`).
 */
export interface HideExclusion {
  target: ExcludeTarget | null
  rule?: Rule
  priority: number
}

/**
 * The verdict on one blurb: how it leaves the listing (`null` when nothing hides
 * it), why, and which categories of rule were responsible.
 */
export interface HideVerdict {
  mode: HideMode | null
  reasons: HideReasons
  kinds: Set<HideKind>
  /**
   * One entry per surviving reason that asked for the work to be *hidden*, in
   * the terms a search filter would need. Empty unless {@link HideVerdict.mode}
   * is `'hide'` — a work that is merely collapsed is still on the page, and
   * excluding what it carries would quietly take it away.
   */
  excludes: HideExclusion[]
  /**
   * The hide rules that lost to a force-show: each matched subject's strongest,
   * at or below the strongest "always show" on the work. The hides that aren't
   * rules (marks, crossovers) are left out — there is no rule to name.
   */
  overruled: OverruledRule[]
}

function addReason(reasons: HideReasons, label: string, item: ReasonItem) {
  if (!(label in reasons))
    reasons[label] = []
  reasons[label]!.push(item)
}

// ---------------------------------------------------------------------------
// Inline exclude buttons. Registered across all hidden works on the page (or in
// the search view) so a filter change made anywhere — here, or a tag/fandom
// toolbar, or the view's own facet rows — re-syncs them.
// ---------------------------------------------------------------------------

interface ExcludeButton {
  button: HTMLButtonElement
  target: ExcludeTarget
  /** Where this button's exclude lands; resolved when the button was built. */
  filter: FilterTarget
}

const excludeButtons: ExcludeButton[] = []

/** What to call the thing being excluded, in the button's hover text. */
function excludeNoun(target: ExcludeTarget): string {
  switch (target.type) {
    case TagType.Fandom: return 'fandom'
    case TagType.Rating: return 'rating'
    case TagType.ArchiveWarning: return 'warning'
    case TagType.Category: return 'category'
    default: return 'tag'
  }
}

function setExcludeButtonState(button: HTMLButtonElement, target: ExcludeTarget, selected: boolean): void {
  button.classList.toggle(EXCLUDE_ACTIVE_CLASS, selected)
  button.setAttribute('aria-pressed', String(selected))
  const label = selected
    ? `Remove "${target.name}" from the excluded ${excludeNoun(target)}s`
    : `Exclude "${target.name}" from the results`
  button.title = label
  button.setAttribute('aria-label', label)
}

function refreshExcludeButtons(): void {
  for (const { button, target, filter } of excludeButtons)
    setExcludeButtonState(button, target, filter.isSelected('exclude', target.name))
}

// Registered once; iterating an empty registry between page runs is a no-op.
onFilterTargetChange(refreshExcludeButtons)

/**
 * Everything a run works out from the options before it can weigh a single
 * blurb. Cached against the options object rather than recomputed per unit,
 * because the search view decorates its results one blurb at a time: a page of
 * fifty builds fifty of these units from the same options, and unpacking the
 * mark table fifty times over would be the most expensive thing on that path.
 *
 * Any options change hands out a fresh object and so a fresh entry — `today`
 * included, which keeps the "fixed for the run, so a listing is consistent"
 * guarantee and merely holds it until the next re-run.
 */
interface RunState {
  hiddenMarks: Map<string, MarkId>
  progress: ProgressSource[]
  today: number
  rules: Rule[]
  /** How mark-hiding takes a work out of the listing, and how strongly it asks. */
  markMode: HideMode
  markPriority: number
  /** The tag sets every blurb's tags go through before the rules see them. */
  tagSets: TagSetIndex | null
}

/** What a {@link RunState} is worked out from: it holds while each of these is the same object. */
type RunStateOptions = Pick<Options, 'workMarks' | 'rules' | 'tagSets'>

const runStates = new WeakMap<RunStateOptions, { from: unknown[], state: RunState }>()

/** Whether anything in `options` can take a work out of a listing. */
export function hidesAnyWork(options: Pick<Options, 'rules' | 'hideCrossovers' | 'hideMarkedForLater' | 'workMarks'>): boolean {
  const { rules, hideCrossovers, hideMarkedForLater, workMarks } = options
  return rules.enabled
    || hideCrossovers.enabled
    || hideMarkedForLater
    // Not `hiddenByMarks`, which leaves out progress marks: a reader whose only
    // hiding mark is the ongoing one would otherwise have nothing hidden.
    || (workMarks.enabled && marksHideAnything(workMarks.marks))
}

function runState(options: RunStateOptions): RunState {
  const { workMarks } = options
  const today = todayEpochDays()
  const from = [workMarks, workMarks.marks, options.rules, options.tagSets, today]
  const cached = runStates.get(options)
  if (cached && cached.from.every((value, i) => value === from[i]))
    return cached.state
  const state: RunState = {
    hiddenMarks: workMarks.enabled ? hiddenByMarks(workMarks.marks) : new Map(),
    // Only the *hiding* progress marks matter here; one left visible is still
    // tracked and still shows its indicator, it just never collapses a work.
    progress: workMarks.enabled
      ? progressSources(workMarks.marks).filter(source => markHidesResults(workMarks.marks, source.id))
      : [],
    today,
    // Presentational rules are handled elsewhere (HighlightTags colours the tag,
    // HideFilters hides it) and never hide or force-show, so they're dropped here.
    rules: options.rules.enabled ? options.rules.filters.filter(ruleAffectsWorks) : [],
    markMode: markHideMode(workMarks),
    markPriority: markHidePriority(workMarks),
    tagSets: tagSetIndexFor(options),
  }
  runStates.set(options, { from, state })
  return state
}

export class HideWorks extends unitReading('hideCrossovers', 'hideMarkedForLater', 'hideShowMatchedValues', 'hideShowReason', 'rules', 'tagSets', 'workMarks') {
  static override get name() { return 'HideWorks' }
  static override get follows() { return [CacheWorkPage, CacheStateButton, KeepMarkedForLater, UpdateWorkBlurb, ApplyTagSets] }

  /**
   * Everything {@link processBlurb} needs beyond the blurb itself — the hiding
   * marks, the work-affecting rules, today's date. Derived from the options
   * rather than copied out in `ready()`, so a unit built only to weigh a blurb
   * (see {@link hideVerdict}) is as good as one that ran; {@link runState}'s
   * cache means every unit sharing an options object shares the work.
   */
  private get run(): RunState {
    return runState(this.options)
  }

  override get enabled() {
    return hidesAnyWork(this.options)
  }

  /**
   * The works on the reader's Marked for Later list, when
   * {@link Options.hideMarkedForLater} applies to this run; null otherwise.
   * Only a run over the whole of an AO3 listing has it: a search view weighs its
   * works through {@link hideVerdict} and decorates them one blurb at a time, and
   * neither is given the list.
   */
  private savedForLater: ReadonlySet<string> | null = null

  private async loadSavedForLater(): Promise<ReadonlySet<string> | null> {
    if (!this.options.hideMarkedForLater || this.root !== document || !hidesMarkedForLaterOn(location.pathname))
      return null
    const userId = parseUser(document)?.userId
    return userId ? loadMarkedForLaterIndex(userId) : null
  }

  static override async clean(): Promise<void> {
    excludeButtons.length = 0
    forgetOverruled()
    clearMenuTriggers(this.name)
    resetFilterSidebarCaches()
    const wrappers = document.querySelectorAll(`.${BLURB_WRAPPER_CLASS}`)
    this.logger.debug('Cleaning wrappers', wrappers)
    for (const wrapper of wrappers)
      unhideBlurb(wrapper.parentNode as HTMLElement, this.name)
  }

  /**
   * Each changed work on the page weighed again, as a re-run would weigh it: a
   * mark can hide a work or show it, and change why. A search view's works are
   * the view's to draw.
   */
  override marksChanged(works: ReadonlySet<string>): void {
    let usedFandomExclude = false
    let touched = false
    for (const blurbElement of this.rootBlurbs()) {
      if (blurbElement.closest(`.${HOST}`))
        continue
      const blurb = knownBlurb(blurbElement) ?? getBlurb(blurbElement)
      if (!blurb.work || !works.has(blurb.work.id))
        continue
      for (let i = excludeButtons.length - 1; i >= 0; i--) {
        if (blurbElement.contains(excludeButtons[i]!.button))
          excludeButtons.splice(i, 1)
      }
      unhideBlurb(blurbElement as HTMLElement, this.owner)
      if (this.weigh(blurbElement, blurb))
        usedFandomExclude = true
      touched = true
    }
    if (touched)
      refreshFilterToolbar()
    if (usedFandomExclude)
      void loadFandomIdLookup().then(refreshExcludeButtons)
  }

  /**
   * The blurbs this run covers. Normally every blurb under the unit's root; when
   * the root *is* a blurb, that blurb alone — the search view decorates its
   * results one at a time, and those blurbs were never on the page for a
   * document-wide scan to have found.
   */
  private rootBlurbs(): Iterable<Element> {
    const { root } = this
    if (root instanceof Element && root.matches('.blurb'))
      return [root]
    return root.querySelectorAll('.blurb')
  }

  override async ready(): Promise<void> {
    this.logger.debug('Hiding works...')
    // A full-page run owns the exclude-button registry and starts it fresh; a
    // per-blurb run only adds to it, or it would drop every button but the last
    // blurb's — which is exactly how the search view runs this unit, one blurb
    // at a time, and its buttons exclude into the view's own facets.
    if (this.root === document)
      excludeButtons.length = 0

    // Collected before the list is read, so a search view mounting meanwhile
    // brings none of its own blurbs into this run.
    const blurbElements = this.rootBlurbs()
    this.savedForLater = await this.loadSavedForLater()

    const started = performance.now()
    let works = 0
    const timing = { matchMs: 0, pageMs: 0 }
    let usedFandomExclude = false
    for (const blurbElement of blurbElements) {
      works++
      // A search view's blurb was parsed already, when its list was read.
      const blurb = knownBlurb(blurbElement) ?? getBlurb(blurbElement)
      if (this.weigh(blurbElement, blurb, timing))
        usedFandomExclude = true
    }
    // A search view's per-blurb runs are left out: its whole set was weighed,
    // and recorded, before any blurb was shown (see `applyHidden`).
    if (this.root === document) {
      recordRuleTiming({ at: Date.now(), where: 'page', works, rules: this.run.rules, ms: performance.now() - started, ...timing })
      // Units are readied together, and this one waits on the saved-work index
      // before it hides anything: the toolbar has counted the hidden works by now.
      refreshFilterToolbar()
    }

    // A fandom exclude button pointed at the sidebar needs the id lookup to show
    // its initial state and to filter on click. Load it lazily, then re-sync any
    // buttons we built.
    if (usedFandomExclude)
      void loadFandomIdLookup().then(refreshExcludeButtons)
  }

  /**
   * Weigh one blurb and take its work out of the listing if the verdict says
   * so, adding the time each half took to `timing`. True when it drew a fandom
   * exclude button, which needs the id lookup.
   */
  private weigh(blurbElement: Element, blurb: Blurb, timing?: { matchMs: number, pageMs: number }): boolean {
    const matchStarted = performance.now()
    const { mode, reasons, kinds, overruled } = this.processBlurb(blurb)
    if (timing)
      timing.matchMs += performance.now() - matchStarted
    recordOverruled(blurbElement, overruled)
    if (!mode)
      return false

    const removal = handedToFilter(blurbElement) ? 'collapse' : mode
    this.logger.log(describeRemoval(removal, blurb, reasons), blurbElement)
    const pageStarted = performance.now()
    const usedFandomExclude = this.hideWork(blurbElement, removal, reasons, kinds)
    if (timing)
      timing.pageMs += performance.now() - pageStarted
    return usedFandomExclude
  }

  /**
   * Decide whether a blurb is hidden, and why.
   *
   * Every rule matching the work is weighed by its priority (see `rulePriority`):
   * the strongest "always show" sets the bar, and only hide reasons *above* that
   * bar survive. A tie goes to the force-show — "always show" is a promise, and
   * matching a hide rule of equal strength shouldn't quietly break it. With
   * everything at its default that reproduces the old behaviour exactly
   * (force-show at the rules settings' "Always show" priority, every other rule
   * at 0), while leaving a hide rule above that able to win, and a force-show
   * dropped below it able to lose.
   *
   * Crossover hiding isn't a rule at all and weighs 0, so an "always show"
   * still overrules it. Marked for Later hiding is never overruled, and weighs
   * the most a rule can when the survivors decide how the work goes.
   * Mark-hiding is weighed too, but at
   * {@link WorkMarks.hidePriority} (9 by default): having read a work already
   * isn't an opinion about it, so a rule saying the work is worth reading has to
   * outrank the mark before it puts one back on the page.
   *
   * What survives then decides *how* the work goes: the strongest surviving
   * reason picks between collapsing the work and taking it away entirely, and a
   * tie goes to hiding — the reader who wrote a hide rule that strong asked for
   * the work gone, and a collapse rule of merely equal strength shouldn't quietly
   * put it back on the page. Mark-hiding says so with {@link WorkMarks.hideMode};
   * crossover and Marked for Later hiding with {@link Options.hideShowReason}.
   */
  processBlurb(blurb: Blurb): HideVerdict {
    const { options: { hideCrossovers, workMarks, hideShowReason, rules: defaults } } = this
    const { hiddenMarks, progress, today, rules, markMode, markPriority, tagSets } = this.run
    const reasons: HideReasons = {}
    const kinds = new Set<HideKind>()
    /** What the crossover and Marked for Later hides ask for; a rule always says for itself. */
    const plainMode: HideMode = hideShowReason ? 'collapse' : 'hide'

    const hides: HideCandidate[] = []
    /** The strongest force-show matching this work; -1 when none does. */
    let bar = -1

    /**
     * Weigh every rule matching one subject: force-shows raise the bar, and the
     * strongest hide becomes that subject's single candidate reason (a tag
     * matching three hide rules is still one thing wrong with the work). Between
     * two of equal strength the one that hides outright wins, for the same reason
     * it wins the contest below.
     */
    const weigh = (matched: Rule[]): Rule | undefined => {
      let best: Rule | undefined
      for (const rule of matched) {
        const priority = rulePriority(rule, defaults)
        if (rule.behavior === 'invert') {
          if (priority > bar)
            bar = priority
          continue
        }
        if (!best) {
          best = rule
          continue
        }
        const bestPriority = rulePriority(best, defaults)
        if (priority > bestPriority)
          best = rule
        else if (priority === bestPriority && ruleHideMode(rule) === 'hide')
          best = rule
      }
      return best
    }

    const addHide = (rule: Rule, label: string, kind: HideKind, item: Omit<ReasonItem, 'rule'>) => {
      hides.push({
        label,
        kind,
        rule,
        priority: rulePriority(rule, defaults),
        mode: ruleHideMode(rule),
        item: { ...item, rule: ruleDescription(rule, defaults) },
      })
    }

    // Marks first: "you already read this" is the reason you're most likely to
    // want to act on, and a collapsed work hides its own title.
    const markId = blurb.work ? hiddenMarks.get(blurb.work.id) : undefined
    if (markId) {
      const config = workMarks.marks[markId]
      const label = markLabel(workMarks.marks, markId)
      hides.push({
        label,
        kind: 'marks',
        priority: markPriority,
        mode: markMode,
        item: {
          value: blurb.work!.name,
          rule: `You marked this work as ${label.toLowerCase()}`,
          icon: markIcon(config?.icon),
        },
      })
    }

    // An ongoing work is collapsed only while it isn't worth opening — there's
    // nothing new since the reader stopped, or a wait-until date they set hasn't
    // come round yet. Weighed like any other mark hide: same priority, same
    // choice between collapsing and hiding.
    const ongoing = blurb.work ? findProgress(progress, blurb.work.id) : null
    if (ongoing) {
      const published = blurb.chapters?.written ?? null
      const state = readiness(ongoing.progress, published, today)
      if (state !== 'ready') {
        const config = workMarks.marks[ongoing.id]
        hides.push({
          label: hiddenLabel(state, markLabel(workMarks.marks, ongoing.id)),
          kind: 'marks',
          priority: markPriority,
          mode: markMode,
          item: {
            value: blurb.work!.name,
            rule: describeProgress(ongoing.progress, published, today),
            icon: markIcon(config?.icon),
          },
        })
      }
    }

    if (blurb.work && this.savedForLater?.has(blurb.work.id)) {
      const label = markLabel(workMarks.marks, SAVED_MARK)
      hides.push({
        label,
        kind: 'later',
        priority: MAX_PRIORITY,
        absolute: true,
        mode: plainMode,
        item: {
          value: blurb.work.name,
          rule: `On your ${label} list`,
          icon: markIcon(workMarks.marks[SAVED_MARK]?.icon),
        },
      })
    }

    if (
      hideCrossovers?.enabled
      && blurb.fandoms.length > hideCrossovers.maxFandoms
    ) {
      hides.push({
        label: 'Too many fandoms',
        kind: 'crossovers',
        priority: 0,
        mode: plainMode,
        item: {
          value: `${blurb.fandoms.length} fandoms`,
          rule: `More than ${hideCrossovers.maxFandoms} fandoms`,
        },
      })
    }

    for (const { subject, rules: matched } of rulesMatchingBlurb(rules, withTagSets(blurb, tagSets))) {
      const rule = weigh(matched)
      if (!rule)
        continue
      switch (subject.kind) {
        case 'tag': {
          const { tag } = subject
          const label = tag.type ? TagType.toDisplayString(tag.type) : 'Tag'
          addHide(rule, label, 'tags', { value: tag.name, exclude: tagExcludeTarget(tag) })
          break
        }
        case 'author': {
          const { author } = subject
          addHide(rule, 'Author', 'authors', { value: author.pseud ? `${author.userId} (${author.pseud})` : author.userId })
          break
        }
        case 'anonymous':
          addHide(rule, 'Author', 'authors', { value: ANONYMOUS_AUTHOR })
          break
        case 'work':
          addHide(rule, 'Work', 'works', { value: subject.entity.name })
          break
        case 'series':
          addHide(rule, 'Series', 'series', { value: subject.entity.name })
          break
      }
    }

    // Settle the contest: anything at or below the force-show bar is overruled,
    // and a work with nothing left is simply shown. The strongest of what's left
    // says how the work goes, hiding outright winning a tie.
    let mode: HideMode | null = null
    let winner = -1
    const excludes: HideExclusion[] = []
    const survivors = hides.filter(candidate => candidate.absolute || candidate.priority > bar)
    for (const candidate of survivors) {
      kinds.add(candidate.kind)
      if (candidate.mode === 'hide')
        excludes.push({ target: candidate.item.exclude ?? null, rule: candidate.rule, priority: candidate.priority })
      if (candidate.priority > winner || (candidate.priority === winner && candidate.mode === 'hide')) {
        winner = candidate.priority
        mode = candidate.mode
      }
    }
    const decides = (candidate: HideCandidate) => candidate.priority === winner && candidate.mode === mode
    const contested = survivors.some(candidate => !decides(candidate))
    for (const candidate of survivors) {
      const item = contested && decides(candidate) ? { ...candidate.item, decisive: true } : candidate.item
      addReason(reasons, candidate.label, item)
    }

    // Only a work that is actually gone has anything to hand a filter; on one
    // that survived, or was merely collapsed, the collected reasons describe a
    // work still on the page.
    const overruled = hides.flatMap(({ rule, priority, absolute }) =>
      rule && !absolute && priority <= bar ? [{ rule, subject: ruleSubject(rule), priority }] : [])
    return { mode, reasons, kinds, excludes: mode === 'hide' ? excludes : [], overruled }
  }

  /**
   * Take the work out of the listing, the way `mode` asks: `'collapse'` squeezes
   * it down to its reason line with a "Show" button, `'hide'` drops the whole
   * `<li>` (the peek pill can still bring it back). Returns true if it rendered
   * at least one fandom exclude button, so the caller knows to load the fandom id
   * lookup.
   */
  hideWork(blurb: Element, mode: HideMode, reasons: HideReasons, kinds: Set<HideKind>): boolean {
    if (blurb instanceof HTMLElement && kinds.size > 0)
      blurb.dataset.ao3eHiddenBy = [...kinds].join(' ')

    // Nothing to explain on a work that isn't there: hide the whole <li>. The
    // wrapper still goes on, so `clean()` and the peek CSS find it.
    if (mode === 'hide') {
      wrapBlurbBody(blurb)
      ;(blurb as HTMLLIElement).hidden = true
      return false
    }

    const showValues = this.options.hideShowMatchedValues
    const reasonsNode = this.buildReasons(blurb, reasons, showValues)
    collapseBlurb(blurb, reasonsNode.node, this.owner)
    return reasonsNode.usedFandomExclude
  }

  buildReasons(blurb: Element, reasons: HideReasons, showValues: boolean): { node: HTMLElement, usedFandomExclude: boolean } {
    const container: HTMLElement = <em class={REASONS_CLASS}></em>
    let usedFandomExclude = false

    Object.entries(reasons).forEach(([label, items], groupIndex) => {
      if (groupIndex > 0)
        container.append(document.createTextNode(' | '))
      // A collapsed work hides its own title (and the indicator that normally
      // rides next to it), so the reason line is the only place left to say
      // *why* at a glance — worth an icon wherever the reason has one.
      const icon = items.find(item => item.icon)?.icon
      if (icon)
        container.append(<span class={REASON_ICON_CLASS}>{icon()}</span>)
      container.append(<span class={LABEL_CLASS}>{`${label}: `}</span>)

      items.forEach((item, i) => {
        if (i > 0)
          container.append(document.createTextNode(', '))

        const text = showValues ? item.value : item.rule
        const title = (showValues ? item.rule : item.value)
          + (item.decisive ? '\nTook precedence over the other reasons.' : '')
        // The rule stays in `title` for desktop hover; tap/click/long-press (and
        // right-click) opens it as a popover so it's reachable without a pointer.
        const valueSpan = <span class={item.decisive ? `${VALUE_CLASS}  ${DECISIVE_CLASS}` : VALUE_CLASS} title={title}>{text}</span>
        attachPopoverTrigger(valueSpan, () => hintNode(title), this.owner)
        container.append(valueSpan)

        const excluder = item.exclude ? this.buildExcludeButton(blurb, item.exclude) : null
        if (excluder) {
          container.append(excluder.button)
          // Only the sidebar's fandom filter needs the id lookup; a search
          // view's fandom facet matches the name it already scraped.
          if (excluder.filter.kind === 'native' && item.exclude!.type === TagType.Fandom)
            usedFandomExclude = true
        }
      })
    })

    return { node: container, usedFandomExclude }
  }

  /**
   * Build an inline exclude button and register it, or null when nothing here
   * can filter the value: the blurb is on a plain listing with no filter
   * sidebar, and not inside a search view either. Returns the registry entry, so
   * the caller can see which of the two filters it ended up pointing at.
   */
  buildExcludeButton(blurb: Element, target: ExcludeTarget): ExcludeButton | null {
    const native = withArchiveNames(nativeTargetForTag(target, target.href), target.name, this.run.tagSets)
    const filter = filterTargetFor(blurb, facetForTagType(target.type), native)
    if (!filter)
      return null

    const button = (
      <button type="button" class={EXCLUDE_CLASS} aria-pressed="false">
        <MdiMinusCircle />
      </button>
    ) as HTMLElement as HTMLButtonElement

    setExcludeButtonState(button, target, filter.isSelected('exclude', target.name))

    button.addEventListener('click', (e) => {
      e.preventDefault()
      // No state written back here: every filter notifies once it has actually
      // moved (the native fandom one only after its id resolves), and that
      // notification is what re-syncs this button along with everything else.
      filter.toggle('exclude', target.name)
    })

    const entry: ExcludeButton = { button, target, filter }
    excludeButtons.push(entry)
    return entry
  }
}

/**
 * Undo what {@link HideWorks.hideWork} did to a blurb: its reason line, the
 * wrapper that hiding toggles, and the marks on the <li> itself, `hidden` among
 * them, without which a work hidden outright would stay invisible until the
 * page was reloaded. {@link file://../searchView/pristine.ts} undoes the same
 * when a blurb goes back to the store.
 */
function unhideBlurb(blurb: HTMLElement, owner: string): void {
  delete blurb.dataset.ao3eHidden
  delete blurb.dataset.ao3eHiddenBy
  blurb.hidden = false
  sweepOwned(owner, blurb)
  const wrapper = blurb.querySelector(`:scope > .${BLURB_WRAPPER_CLASS}`)
  if (wrapper) {
    blurb.append(...wrapper.childNodes)
    wrapper.remove()
  }
}

/**
 * Move a blurb's contents into the element that hiding toggles, and return it.
 *
 * Everything the reader would have seen goes inside, so showing the work again
 * is one attribute, and `clean()` and the peek CSS have one node to look for
 * however the work was taken away.
 */
function wrapBlurbBody(blurb: Element): HTMLElement {
  const wrapper = (
    <div class={BLURB_WRAPPER_CLASS} data-ao3e-hidden></div>
  ) as HTMLElement
  wrapper.append(...blurb.childNodes)
  blurb.append(wrapper)
  return wrapper
}

/**
 * Squeeze a blurb down to a line saying why, with a button that brings it back:
 * the shape a rule-hidden work takes when the reader would rather be told than
 * left wondering what went missing.
 *
 * Exported because it isn't only rules that need it. A view that pages the works
 * itself can be holding a slot for a work that has stopped qualifying — keeping
 * the reader's place is worth more than the slot — and such a work has to read
 * as the same kind of thing, not as a second invention. `reason` is the line's
 * own wording: for a rule, the nodes naming what it matched; for anything else,
 * a sentence, which is wrapped in the same emphasis the rules' reasons use.
 * The line is `owner`'s, whose clean takes it down.
 */
export function collapseBlurb(blurb: Element, reason: Node | string, owner: string): void {
  // Already set aside, by a rule or by whoever asked first. A second pass would
  // bury the first reason line inside the second's wrapper, and the reader would
  // have two "Show" buttons to press before seeing anything.
  if (blurb.querySelector(`:scope > .${BLURB_WRAPPER_CLASS}`))
    return
  const wrapper = wrapBlurbBody(blurb)
  const reasonNode = typeof reason === 'string'
    ? (<em class={REASONS_CLASS}>{reason}</em>) as HTMLElement
    : reason
  const isHiddenSpan: HTMLSpanElement = <span title="This work is hidden."><MdiEyeOff /></span>
  const wasHiddenSpan: HTMLSpanElement = <span title="This work was hidden."><MdiEye /></span>
  const showButtonSpan: HTMLSpanElement = (
    <span>
      <MdiEye />
      {' '}
      Show
    </span>
  )
  const hideButtonSpan: HTMLSpanElement = (
    <span>
      <MdiEyeOff />
      {' '}
      Hide
    </span>
  )
  const toggleButton = <button>{showButtonSpan}</button>
  const msg = (
    <div class={`${ADDON_CLASS}  ${ADDON_CLASS}--hide-works--msg`}>
      <div class={`${ADDON_CLASS}--hide-works--reason-line`}>
        {isHiddenSpan}
        {reasonNode}
      </div>
      <div class="actions">{toggleButton}</div>
    </div>
  )

  toggleButton.addEventListener('click', (e: MouseEvent) => {
    e.preventDefault()
    if (wrapper.dataset.ao3eHidden !== undefined) {
      isHiddenSpan.parentNode!.replaceChild(wasHiddenSpan, isHiddenSpan)
      toggleButton!.replaceChild(hideButtonSpan, showButtonSpan)
      delete wrapper.dataset.ao3eHidden
    }
    else {
      wasHiddenSpan.parentNode!.replaceChild(isHiddenSpan, wasHiddenSpan)
      toggleButton!.replaceChild(showButtonSpan, hideButtonSpan)
      wrapper.dataset.ao3eHidden = ''
    }
  })

  blurb.insertBefore(stampOwner(msg, owner), blurb.childNodes[0]!)
}

/**
 * Whether this work's hide reasons were handed to a search view's own filter
 * (see `AutoExcludeHidden` and the search view's `applyHidden`). Such a work is
 * only on screen at all because the reader lifted that exclusion — so it
 * collapses to its reason line, with a "Show" button, rather than leaving the
 * empty slot an outright hide would.
 */
function handedToFilter(blurb: Element): boolean {
  return blurb instanceof HTMLElement && blurb.dataset.ao3eFiltered !== undefined
}

/**
 * The hover text as nodes, one line per line.
 *
 * `openPopover` renders a string as a text node, where the `\n` of a two-line
 * hint — the ongoing mark's, which says what's unread *and* what the wait-until
 * date does — collapses like any other HTML whitespace and reads as one run-on
 * sentence. The `title=` attribute honours the newline, so only the
 * tap/long-press path needs this.
 */
function hintNode(text: string): Node {
  const fragment = document.createDocumentFragment()
  for (const line of text.split('\n'))
    fragment.append(<div>{line}</div>)
  return fragment
}

/**
 * What a matched tag's exclude button excludes. Which filter field, checkbox or
 * facet that turns into is `filterTarget`'s business — all this has to carry is
 * the tag itself, plus its link so an unknown fandom's id can still be fetched.
 */
function tagExcludeTarget(tag: BlurbTag): ExcludeTarget {
  // A prime the work doesn't carry has no link of its own.
  return { name: tag.name, type: tag.type, href: tag.href ?? tagUrlFromName(tag.name) }
}

/**
 * Weigh one blurb the way the unit does, without running it — for asking "would
 * this work be hidden?" about works that aren't (yet) on screen. The search view
 * needs the answer for every work it holds, not just the page it's showing: a
 * work a rule hides outright is dropped from the results entirely, so a page
 * still fills with the number of works the reader asked for.
 *
 * A throwaway unit rather than a free function so there is exactly one copy of
 * the contest; `runState`'s cache means a whole listing pays for the mark table
 * once, however many of these are built.
 */
export function hideVerdict(blurb: Blurb, options: HideWorks['options']): HideVerdict {
  return new HideWorks(options).processBlurb(blurb)
}

/** The rules {@link hideVerdict} weighs: the enabled ones able to hide or show a work. */
export function hidingRules(options: RunStateOptions): Rule[] {
  return runState(options).rules
}
