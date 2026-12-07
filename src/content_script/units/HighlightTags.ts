import type { UnitClass } from '#content_script/Unit.js'

import { ADDON_CLASS, highlightingRules, ruleMatchesTag } from '#common'
import { undoClass } from '#content_script/attributes.ts'
import { unitReading } from '#content_script/Unit.js'
import { getTagFromElement } from '#content_script/utils.js'

import { ApplyTagSets } from './ApplyTagSets.ts'
import { TextReplace } from './TextReplace.ts'

const HIGHLIGHT_CLASS = `${ADDON_CLASS}--highlight-tag`
const COLOR_PROP = '--ao3e-highlight-color'

/** Tag links, as they appear in blurbs and on work pages. */
const TAG_SELECTOR = 'a.tag'

/**
 * Highlights "favourite" tags: any tag matching a rule that highlights — a
 * `'highlight'` rule, or an `'invert'` rule that hasn't opted out — gets a
 * coloured background wherever it appears. Purely visual: it never hides or
 * force-shows a work (that's HideWorks' job).
 */
export class HighlightTags extends unitReading('rules') {
  static override get name() { return 'HighlightTags' }
  static override get follows(): readonly UnitClass[] { return [ApplyTagSets, TextReplace] }
  override get enabled() { return this.options.rules.enabled }

  static override async clean(): Promise<void> {
    undoClass(HIGHLIGHT_CLASS, [COLOR_PROP])
  }

  override async ready(): Promise<void> {
    const { filters, colors } = this.options.rules
    const highlights = highlightingRules(filters, colors)
    if (highlights.length === 0)
      return

    let count = 0
    for (const el of this.root.querySelectorAll(TAG_SELECTOR)) {
      const tag = getTagFromElement(el)
      const match = highlights.find(h => ruleMatchesTag(h.rule, tag))
      if (!match)
        continue
      el.classList.add(HIGHLIGHT_CLASS)
      if (el instanceof HTMLElement)
        el.style.setProperty(COLOR_PROP, match.color)
      count++
    }

    this.logger.debug(`Highlighted ${count} tags.`)
  }
}
