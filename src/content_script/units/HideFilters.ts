import type { Rule, Tag } from '#common'
import type { UnitClass } from '#content_script/Unit.js'

import { ruleMatchesTag, TagType } from '#common'
import { checkboxTagName } from '#content_script/filterSidebar.js'
import { hideElement, hideTagLink, settleTrailingCommas, unhideTags } from '#content_script/tagLists.ts'
import { unitReading } from '#content_script/Unit.js'
import { getTagFromElement } from '#content_script/utils.js'

import { ApplyTagSets } from './ApplyTagSets.ts'
import { HighlightTags } from './HighlightTags.ts'

/** Tag links, in blurb tag lists and in a work's own meta list. */
const TAG_SELECTOR = 'a.tag'

/**
 * The sidebar's id-keyed filter checkbox groups and the tag type each lists.
 * Matched on the `[…_ids][]` tail so one selector covers both the include and
 * the exclude column. The free-text tag fields hold only what the user typed, so
 * there's nothing to hide there.
 */
const SIDEBAR_GROUPS: [key: string, type: TagType][] = [
  ['rating_ids', TagType.Rating],
  ['archive_warning_ids', TagType.ArchiveWarning],
  ['category_ids', TagType.Category],
  ['fandom_ids', TagType.Fandom],
  ['relationship_ids', TagType.Relationship],
  ['character_ids', TagType.Character],
  ['freeform_ids', TagType.Freeform],
]

/**
 * Hides the tags themselves for filters set to `'hideFilter'` — noise tags like
 * "Story" or "<character> is a jerk" that say nothing about whether you want the
 * work. Wherever such a tag is listed it's taken out of the page: a work's tag
 * list (blurbs and the work's own meta) and the "Sort and Filter" sidebar's
 * include/exclude lists. The work itself is untouched — that's HideWorks' job,
 * and `hideFilter` deliberately takes no part in it (see `ruleAffectsWorks`).
 *
 * The search view has no DOM sidebar to walk; its facet rows are filtered from
 * the same rules by `makeFacetHider` (searchView/decorate.ts).
 *
 * While the reader shows the original tags (`showOriginalTags`), nothing is
 * hidden: the page lists every tag as AO3 sent it.
 */
export class HideFilters extends unitReading('rules', 'showOriginalTags') {
  static override get name() { return 'HideFilters' }
  static override get follows(): readonly UnitClass[] { return [ApplyTagSets, HighlightTags] }
  override get enabled() { return this.options.rules.enabled }

  static override async clean(): Promise<void> {
    // The classes sit on native page elements, so the generic ADDON_CLASS
    // cleanup won't catch them — undo them by hand.
    unhideTags(document)
  }

  override async ready(): Promise<void> {
    if (this.options.showOriginalTags)
      return
    const filters = this.options.rules.filters.filter(f => f.behavior === 'hideFilter')
    if (filters.length === 0)
      return

    const count = this.hideTagLinks(filters) + this.hideSidebarRows(filters)
    this.logger.debug(`Hid ${count} tags.`)
  }

  /** Hide matching tags in every tag list under `root`. Returns how many. */
  private hideTagLinks(filters: Rule[]): number {
    // Lists we hid something in, so their trailing comma can be fixed up after.
    const lists = new Set<HTMLElement>()
    let count = 0

    for (const el of this.root.querySelectorAll(TAG_SELECTOR)) {
      const name = el.textContent?.trim()
      if (!name)
        continue
      const tag: Tag = { ...getTagFromElement(el), name }
      if (!filters.some(f => ruleMatchesTag(f, tag)))
        continue

      hideTagLink(el, lists)
      count++
    }
    settleTrailingCommas(lists)
    return count
  }

  /** Hide matching rows in the filter sidebar's include/exclude lists. Returns how many. */
  private hideSidebarRows(filters: Rule[]): number {
    // The sidebar is page furniture, not part of a blurb — skip it when we're
    // scoped to one (the search view decorating a single freshly scraped work).
    if (!(this.root instanceof Document))
      return 0

    let count = 0
    for (const [key, type] of SIDEBAR_GROUPS) {
      for (const input of this.root.querySelectorAll<HTMLInputElement>(`input[type="checkbox"][name$="[${key}][]"]`)) {
        // Never hide a filter the user has actually turned on — a checked box
        // that vanished would be an invisible constraint on their results.
        if (input.checked)
          continue
        const name = checkboxTagName(input)
        if (!name || !filters.some(f => ruleMatchesTag(f, { name, type })))
          continue
        const row = input.closest<HTMLElement>('li') ?? input.closest<HTMLElement>('label') ?? input
        hideElement(row)
        count++
      }
    }
    return count
  }
}
