import MdiArrowCollapseLeft from '~icons/mdi/arrow-collapse-left.jsx'
import MdiArrowCollapseRight from '~icons/mdi/arrow-collapse-right.jsx'
import MdiArrowExpandHorizontal from '~icons/mdi/arrow-expand-horizontal.jsx'
import MdiCloseCircleOutline from '~icons/mdi/close-circle-outline.jsx'

import type { WordCountBound, WordCountRange } from '#common'
import type { MenuItem } from '#content_script/contextMenu.js'

import { ADDON_CLASS, formatBoundPick, formatWordCountRange, isValidRange, sameRange, serializeWordCountQuery, uniqueBounds, withBound } from '#common'
import { undoClass } from '#content_script/attributes.ts'
import { attachMenuTrigger, clearMenuTriggers } from '#content_script/contextTrigger.js'
import { searchFilterChanged } from '#content_script/pendingSearch.js'
import { findFacetBridge } from '#content_script/searchView/facetBridge.ts'
import { unitReading } from '#content_script/Unit.js'
import { getWordCountRange, hasWordCountFields, setWordCountRange } from '#content_script/wordCountFilter.js'
import React from '#dom'

import { Stats } from './Stats/Stats.ts'

/**
 * Turns the word count in a work's stats line into a length filter: click (or
 * right-click / long-press) it for a menu of the quick ranges from the options,
 * plus a row clearing whatever range is currently applied and a section per
 * bound, for moving one edge of the current range without touching the other.
 *
 * Where the pick lands depends on where the blurb is. Inside one of our
 * in-memory search views it drives that view's own word-count filter (via
 * {@link findFacetBridge}); on a native listing it fills AO3's Word Count filter
 * and stops there, like every other pick that lands in the sidebar — the reader
 * may have more to change, and runs the search when they're ready (the
 * pending-search prompt offers to, see {@link searchFilterChanged}).
 *
 * Both the "Words:" label and the number are wired, since either is a natural
 * thing to aim at.
 */
const WORD_COUNT_SELECTOR = '.blurb dl.stats dt.words, .blurb dl.stats dd.words'

/** Marks the decorated stats entries, so CSS can hint that they're clickable. */
const WORD_COUNT_CLASS = `${ADDON_CLASS}--word-count`

/** Where a picked range should be written, for one particular blurb. */
interface WordCountTarget {
  current: () => WordCountRange | null
  apply: (range: WordCountRange | null) => void
}

/**
 * Resolve the target for `el`: the search view containing it, else the page's
 * own word-count filter. Null when neither can filter by length (e.g. a listing
 * with no Sort & Filter sidebar), in which case no menu is attached at all.
 */
function targetFor(el: Element): WordCountTarget | null {
  const bridge = findFacetBridge(el)
  if (bridge) {
    return {
      current: () => bridge.getWordCount(),
      apply: range => bridge.setWordCount(range),
    }
  }
  if (hasWordCountFields()) {
    return {
      current: () => getWordCountRange(),
      apply: (range) => {
        if (!setWordCountRange(range))
          return
        searchFilterChanged(range
          ? `Word count filter set to ${formatWordCountRange(range)} words.`
          : 'Word count filter cleared.')
      },
    }
  }
  return null
}

/** The heading and icon each single-bound section is drawn under. */
const BOUND_SECTIONS: Record<WordCountBound, { heading: string, icon: () => Node }> = {
  from: { heading: 'Set lower bound', icon: () => <MdiArrowCollapseLeft /> },
  to: { heading: 'Set upper bound', icon: () => <MdiArrowCollapseRight /> },
}

/**
 * The rows of one bound section: every distinct `side` bound the configured
 * ranges use, ascending. Each sets that bound alone — see {@link withBound} for
 * what happens to the other one, and {@link formatBoundPick} for why a row that
 * can't leave it alone is labelled with the whole range it would produce.
 */
function boundItems(
  target: WordCountTarget,
  current: WordCountRange | null,
  ranges: WordCountRange[],
  side: WordCountBound,
): MenuItem[] {
  const { heading, icon } = BOUND_SECTIONS[side]
  return uniqueBounds(ranges, side).map((value) => {
    const active = current?.[side] === value
    return {
      icon,
      label: formatBoundPick(current, side, value),
      action: side,
      value: String(value),
      scope: 'search',
      heading,
      active,
      // As with the whole ranges: the bound already on would re-run the same
      // search, so its row is inert.
      disabled: active,
      onSelect: () => target.apply(withBound(current, side, value)),
    }
  })
}

/** Build the menu fresh at open time, so the "current range" rows are accurate. */
function buildWordCountMenu(target: WordCountTarget, ranges: WordCountRange[]): MenuItem[] {
  const items: MenuItem[] = []
  const current = target.current()

  if (current) {
    items.push({
      icon: () => <MdiCloseCircleOutline />,
      label: `Clear word count filter (${formatWordCountRange(current)})`,
      action: 'clear',
      scope: 'search',
      onSelect: () => target.apply(null),
    })
  }

  for (const range of ranges) {
    // A range saved before a validation rule tightened (or hand-edited in
    // storage) would filter to nothing — leave it out rather than offer it.
    if (!isValidRange(range))
      continue
    const active = current !== null && sameRange(current, range)
    items.push({
      icon: () => <MdiArrowExpandHorizontal />,
      label: `${formatWordCountRange(range)} words`,
      action: 'range',
      value: serializeWordCountQuery(range),
      scope: 'search',
      active,
      // Re-applying the range that's already on would just re-run the same
      // search, so the active row is inert.
      disabled: active,
      onSelect: () => target.apply(range),
    })
  }

  items.push(
    ...boundItems(target, current, ranges, 'from'),
    ...boundItems(target, current, ranges, 'to'),
  )

  return items
}

export class WordCountToolbar extends unitReading('wordCountToolbar') {
  static override get name() { return 'WordCountToolbar' }
  static override get follows() { return [Stats] }
  override get enabled() { return this.options.wordCountToolbar.enabled }

  static override async clean(): Promise<void> {
    clearMenuTriggers(this.name)
    undoClass(WORD_COUNT_CLASS)
  }

  override async ready(): Promise<void> {
    const ranges = this.options.wordCountToolbar.ranges
    let count = 0

    for (const el of this.root.querySelectorAll<HTMLElement>(WORD_COUNT_SELECTOR)) {
      const target = targetFor(el)
      if (!target)
        continue
      // Unlike the tag/fandom links this isn't a link, so there's no navigation
      // to weigh against: a plain click always opens the menu (while the menus
      // are enabled at all).
      el.classList.add(WORD_COUNT_CLASS)
      attachMenuTrigger(el, () => buildWordCountMenu(target, ranges), { clickToOpen: true, owner: this.owner })
      count++
    }

    this.logger.debug(`Added word-count menus to ${count} stats entries.`)
  }
}
