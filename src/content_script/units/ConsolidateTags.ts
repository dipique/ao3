import type { ConsolidatedTag, ConsolidationIndex, Tag } from '#common'

import { ADDON_CLASS, consolidateTags, consolidationIndexFor, originalTagsHover, tagNameKey, tagUrlFromName } from '#common'
import { hideTagLink, restoreTagHovers, SEPARATOR_CLASS, setTagHover, settleTrailingCommas, tagItem, unhideTags } from '#content_script/tagLists.ts'
import { Unit } from '#content_script/Unit.js'
import { getTagFromElement } from '#content_script/utils.js'

/**
 * The tag links of one work, as AO3 drew them: a blurb's fandoms and tag list
 * (not a bookmark's own tags), or a work page's meta list.
 */
const BLURB_TAG_LINKS = '.fandoms a.tag, :not(.own) > ul.tags a.tag'
const META_TAG_LINKS = 'dd.tags a.tag'
/** Marks what this unit inserted: a prime, and the separator before one in a fandom heading. */
const INSERTED_CLASS = `${ADDON_CLASS}--consolidated`

interface LinkTag extends ConsolidatedTag {
  link: Element
}

/**
 * Shows each work's tags with the reader's tag consolidation applied: every
 * synonym is hidden the way a Hide Tag rule hides a tag, and its prime is shown
 * once in its place, as an ordinary tag link the menus, highlights and Hide Tag
 * rules after it treat like any other. A prime that replaced other tags names
 * them in its hover text.
 *
 * AO3's own Sort & Filter sidebar is left alone: its rows filter by AO3's tags.
 */
export class ConsolidateTags extends Unit {
  static override get name() { return 'ConsolidateTags' }

  private get index(): ConsolidationIndex | null {
    return consolidationIndexFor(this.options)
  }

  override get enabled() { return this.index !== null }

  /**
   * The inserted primes carry {@link ADDON_CLASS}, and go with the sweep that
   * follows every unit's clean; the hidden synonyms and the hover text sit on
   * AO3's own elements, so they are undone here.
   */
  static override async clean(): Promise<void> {
    unhideTags(document)
    restoreTagHovers(document)
  }

  override async ready(): Promise<void> {
    const index = this.index
    if (!index)
      return
    const lists = new Set<HTMLElement>()
    for (const [work, selector] of this.works()) {
      // Run again over the same work, it starts from AO3's markup.
      for (const inserted of work.querySelectorAll(`.${INSERTED_CLASS}`))
        inserted.remove()
      restoreTagHovers(work)
      consolidateWork(Array.from(work.querySelectorAll(selector)), index, lists)
    }
    settleTrailingCommas(lists)
  }

  /** Every work under the root, with the selector for its tag links. */
  private* works(): Iterable<[Element, string]> {
    const { root } = this
    if (root instanceof Element && root.matches('.blurb')) {
      yield [root, BLURB_TAG_LINKS]
      return
    }
    for (const blurb of root.querySelectorAll('.blurb'))
      yield [blurb, BLURB_TAG_LINKS]
    for (const meta of root.querySelectorAll('dl.work.meta'))
      yield [meta, META_TAG_LINKS]
  }
}

function consolidateWork(links: Element[], index: ConsolidationIndex, lists: Set<HTMLElement>): void {
  const tags: LinkTag[] = links
    .filter(link => !link.closest(`.${ADDON_CLASS}`))
    .map(link => ({ ...getTagFromElement(link), name: link.textContent!.trim(), link }))
  if (tags.length === 0)
    return

  for (const tag of tags) {
    const key = tagNameKey(tag.name)
    if (!index.primes.has(key) && index.primesOf.has(key) && !isFixed(tag))
      hideTagLink(tag.link, lists)
  }

  /** Where the next prime standing in for a synonym goes: after the synonym, or after the prime inserted there before it. */
  const cursors = new Map<Element, Element>()
  for (const tag of consolidateTags(tags, index)) {
    if (!tag.originals)
      continue
    const hover = originalTagsHover(tag.name, tag.originals)
    if ('link' in tag) {
      if (hover)
        setTagHover(tag.link, hover)
      continue
    }
    const anchor = tags.find(t => tagNameKey(t.name) === tagNameKey(tag.originals![0]!))
    if (!anchor)
      continue
    const after = cursors.get(anchor.link) ?? tagItem(anchor.link)
    const inserted = insertPrime(anchor.link, after, tag.name, hover, cursors.has(anchor.link))
    cursors.set(anchor.link, inserted)
    if (inserted.parentElement)
      lists.add(inserted.parentElement)
  }
}

function isFixed(tag: Tag): boolean {
  return tag.type === 'r' || tag.type === 'c'
}

/**
 * Insert a prime after `after`, as a copy of the synonym's own list item (so it
 * keeps the synonym's type class and styling), linking to the prime's AO3 page.
 * A fandom heading lists its links bare: there the copy is the link itself,
 * wrapped so it can carry the marker, with a separator when it follows another
 * prime inserted for the same synonym.
 */
function insertPrime(synonymLink: Element, after: Element, name: string, hover: string | null, follows: boolean): Element {
  const item = tagItem(synonymLink)
  let added: HTMLElement
  let link: HTMLAnchorElement
  if (item !== synonymLink) {
    added = item.cloneNode(true) as HTMLElement
    link = added.querySelector<HTMLAnchorElement>('a.tag')!
  }
  else {
    link = synonymLink.cloneNode(false) as HTMLAnchorElement
    added = document.createElement('span')
    added.append(link)
  }
  // Nothing of the synonym's own carries over: what the units marked it with, or its id.
  for (const el of [added, ...added.querySelectorAll('*')]) {
    el.classList.remove(...[...el.classList].filter(c => c === ADDON_CLASS || c.startsWith(`${ADDON_CLASS}--`)))
    el.removeAttribute('id')
    for (const attr of el.getAttributeNames()) {
      if (attr.startsWith('data-ao3e-'))
        el.removeAttribute(attr)
    }
  }
  added.classList.add(ADDON_CLASS, INSERTED_CLASS)
  link.textContent = name
  link.removeAttribute('title')
  link.href = new URL(tagUrlFromName(name), (synonymLink as HTMLAnchorElement).href || document.baseURI).href
  if (hover)
    link.title = hover
  after.after(added)
  if (follows && item === synonymLink) {
    const separator = document.createElement('span')
    separator.className = `${ADDON_CLASS} ${INSERTED_CLASS} ${SEPARATOR_CLASS}`
    separator.textContent = ', '
    added.before(separator)
  }
  return added
}
