import type { TagSetIndex, TagSetTag } from '#common'
import type { UnitClass } from '#content_script/Unit.js'

import { ADDON_CLASS, applyTagSets, tagSetHover, tagSetIndexFor, TagType, tagUrlFromName } from '#common'
import { hideElement, hideTagLink, isTagHidden, restoreTagHovers, SEPARATOR_CLASS, setTagHover, settleTrailingCommas, tagItem, unhideTags } from '#content_script/tagLists.ts'
import { unitReading } from '#content_script/Unit.js'
import { getTagFromElement } from '#content_script/utils.js'

import { CacheStateButton } from './CacheStateButton.tsx'
import { CacheWorkPage } from './CacheWorkPage.ts'
import { HideFilters } from './HideFilters.ts'
import { KeepMarkedForLater } from './KeepMarkedForLater.ts'
import { UpdateWorkBlurb } from './UpdateWorkBlurb.ts'

/**
 * The tag links of one work, as AO3 drew them: a blurb's fandoms and tag list
 * (not a bookmark's own tags), or a work page's meta list.
 */
const BLURB_TAG_LINKS = '.fandoms a.tag, :not(.own) > ul.tags a.tag'
const META_TAG_LINKS = 'dd.tags a.tag'
/**
 * Marks what this unit inserted: an added tag, the separator before one in a
 * fandom heading, and a group built for a type the work had no tag of.
 */
const INSERTED_CLASS = `${ADDON_CLASS}--tag-set-added`

/** AO3's order of the tag groups a set can add a tag to, after the fandoms. */
const LIST_GROUPS: readonly TagType[] = [TagType.ArchiveWarning, TagType.Relationship, TagType.Character, TagType.Freeform]

/** The class AO3 gives a work page's `dt` and `dd` for each type, in the order it lists them. */
const META_CLASSES: readonly [TagType, string][] = [
  [TagType.Rating, 'rating'],
  [TagType.ArchiveWarning, 'warning'],
  [TagType.Category, 'category'],
  [TagType.Fandom, 'fandom'],
  [TagType.Relationship, 'relationship'],
  [TagType.Character, 'character'],
  [TagType.Freeform, 'freeform'],
]

/** On one of AO3's own `dt`s given a label for the number of tags it now shows: the label it had. */
const LABEL_ATTR = 'data-ao3e-label-original'

interface LinkTag extends TagSetTag {
  link: Element
}

/**
 * Put back what {@link ApplyTagSets} did under `root`: take its tags and groups
 * out, and show AO3's tags, labels and hover text as AO3 drew them. Tags a Hide
 * Tag rule hid come back too, for that unit to hide again after this one.
 */
export function undoTagSets(root: ParentNode): void {
  for (const inserted of root.querySelectorAll(`.${INSERTED_CLASS}`))
    inserted.remove()
  for (const dt of root.querySelectorAll(`[${LABEL_ATTR}]`)) {
    dt.textContent = dt.getAttribute(LABEL_ATTR)
    dt.removeAttribute(LABEL_ATTR)
  }
  unhideTags(root)
  restoreTagHovers(root)
}

/**
 * Shows each work's tags with the reader's tag sets applied: every tag a set
 * removes is hidden the way a Hide Tag rule hides a tag, and every tag a set
 * adds is shown once in its place, as an ordinary tag link the menus,
 * highlights and Hide Tag rules after it treat like any other. A tag a set
 * added or kept names where it came from in its hover text.
 *
 * An added tag joins its type's group. Where the work has no tag of that type,
 * the group is built where AO3 would list it: an item in a blurb's tag list,
 * or a label and list in a work page's details.
 *
 * AO3's own Sort & Filter sidebar is left alone: its rows filter by AO3's tags.
 */
export class ApplyTagSets extends unitReading('showOriginalTags', 'tagSets') {
  static override get name() { return 'ApplyTagSets' }
  // HideFilters' clean shows every hidden tag again, the ones a set removed too.
  static override get follows(): readonly UnitClass[] { return [CacheWorkPage, CacheStateButton, KeepMarkedForLater, UpdateWorkBlurb, HideFilters] }

  private get index(): TagSetIndex | null {
    return tagSetIndexFor(this.options)
  }

  /** Off while the reader shows the original tags, so {@link clean} puts AO3's markup back. */
  override get enabled() { return this.index !== null && !this.options.showOriginalTags }

  static override async clean(): Promise<void> {
    undoTagSets(document)
  }

  override async ready(): Promise<void> {
    const index = this.index
    if (!index)
      return
    const lists = new Set<HTMLElement>()
    for (const [work, selector] of this.works()) {
      // Run again over the same work, it starts from AO3's markup.
      undoTagSets(work)
      applyToWork(work, Array.from(work.querySelectorAll(selector)), index, lists)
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

function applyToWork(work: Element, links: Element[], index: TagSetIndex, lists: Set<HTMLElement>): void {
  const tags: LinkTag[] = links
    .filter(link => !link.closest(`.${ADDON_CLASS}`))
    .map(link => ({ ...getTagFromElement(link), name: link.textContent!.trim(), link }))
  if (tags.length === 0)
    return

  const result = applyTagSets(tags, index)
  const shown = new Set(result.flatMap(tag => 'link' in tag ? [tag.link] : []))
  for (const tag of tags) {
    if (!shown.has(tag.link))
      hideTagLink(tag.link, lists)
  }

  const at = new Map(tags.map((tag, i) => [tag.link, i]))
  /** Where in the work's tags each entry of the result is, or undefined for an added tag. */
  const positions = result.map(tag => 'link' in tag ? at.get(tag.link) : undefined)
  /** For each link an added tag was copied from, the copy added after it last. */
  const inserted = new Map<Element, Element>()
  /** The last tag added of each type, and the link inside it. */
  const lastAdded = new Map<TagType, { item: Element, link: Element }>()
  let previous = 0
  result.forEach((tag, r) => {
    const hover = tagSetHover(tag)
    if ('link' in tag) {
      if (hover)
        setTagHover(tag.link, hover)
      previous = positions[r]!
      return
    }
    // Every link between the last one shown and the next is hidden, so the
    // added tag can go after any of them: the last of its own type keeps it in
    // that type's list. Failing that, it follows a tag of its type added
    // already, or any of its type the work has, hidden or not.
    const next = positions.slice(r + 1).find(position => position !== undefined) ?? tags.length
    const sameType = (t: LinkTag) => t.type === tag.type
    const near = tag.type === undefined ? tags[previous] : tags.slice(previous, next).findLast(sameType)
    const earlier = tag.type === undefined ? undefined : lastAdded.get(tag.type)
    const anywhere = tag.type === undefined ? undefined : tags.findLast(sameType)
    const source = near
      ? { link: near.link, after: inserted.get(near.link) ?? tagItem(near.link) }
      : earlier
        ? { link: earlier.link, after: earlier.item }
        : anywhere
          ? { link: anywhere.link, after: inserted.get(anywhere.link) ?? tagItem(anywhere.link) }
          : null
    const added = source
      ? insertTag(source.link, source.after, tag.name, hover)
      : tag.type === undefined ? null : insertGroup(work, tag.type, tag.name, hover)
    if (!added)
      return
    if (source)
      inserted.set(source.link, added)
    if (tag.type !== undefined)
      lastAdded.set(tag.type, { item: added, link: added.matches('a.tag') ? added : added.querySelector('a.tag')! })
    if (added.parentElement)
      lists.add(added.parentElement)
  })

  if (work.matches('dl.work.meta'))
    settleGroups(work)
}

/** Strip what the units marked an element and its descendants with, and its ids. */
function unmark(root: Element): void {
  for (const el of [root, ...root.querySelectorAll('*')]) {
    el.classList.remove(...[...el.classList].filter(c => c === ADDON_CLASS || c.startsWith(`${ADDON_CLASS}--`)))
    el.removeAttribute('id')
    for (const attr of el.getAttributeNames()) {
      if (attr.startsWith('data-ao3e-'))
        el.removeAttribute(attr)
    }
  }
}

/** Point a link at a tag's AO3 page, resolving it against `base`. */
function setTagLink(link: HTMLAnchorElement, name: string, hover: string | null, base: string): void {
  link.textContent = name
  link.removeAttribute('title')
  link.href = new URL(tagUrlFromName(name), base || document.baseURI).href
  if (hover)
    link.title = hover
}

/**
 * Insert a tag after `after`, as a copy of the list item of `sourceLink` (so it
 * keeps that link's type class and styling), linking to the tag's AO3 page. A
 * fandom heading lists its links bare: there the copy is the link itself,
 * wrapped so it can carry the marker, after a separator that
 * {@link settleTrailingCommas} shows only between two links that show.
 */
function insertTag(sourceLink: Element, after: Element, name: string, hover: string | null): Element {
  const item = tagItem(sourceLink)
  let added: HTMLElement
  let link: HTMLAnchorElement
  if (item !== sourceLink) {
    added = item.cloneNode(true) as HTMLElement
    link = added.querySelector<HTMLAnchorElement>('a.tag')!
  }
  else {
    link = sourceLink.cloneNode(false) as HTMLAnchorElement
    added = document.createElement('span')
    added.append(link)
  }
  unmark(added)
  added.classList.add(ADDON_CLASS, INSERTED_CLASS)
  setTagLink(link, name, hover, (sourceLink as HTMLAnchorElement).href)
  after.after(added)
  if (item === sourceLink)
    added.before(separator())
  return added
}

function separator(): HTMLElement {
  const el = document.createElement('span')
  el.className = `${ADDON_CLASS} ${INSERTED_CLASS} ${SEPARATOR_CLASS}`
  el.textContent = ', '
  return el
}

/** A new tag link, marked as inserted. */
function newTagLink(name: string, hover: string | null, base: string): HTMLAnchorElement {
  const link = document.createElement('a')
  link.className = 'tag'
  setTagLink(link, name, hover, base)
  return link
}

/** Mark a built element as inserted. */
function inserted<E extends Element>(el: E): E {
  el.classList.add(ADDON_CLASS, INSERTED_CLASS)
  return el
}

/**
 * Build the group for a type the work has no tag of, holding one tag, where
 * AO3 would list it. Returns the element holding the tag, or null when the
 * work has nowhere to put it.
 */
function insertGroup(work: Element, type: TagType, name: string, hover: string | null): Element | null {
  const base = work.querySelector<HTMLAnchorElement>('a.tag')?.href ?? ''
  if (work.matches('dl.work.meta'))
    return insertMetaGroup(work, type, newTagLink(name, hover, base))

  if (type === TagType.Fandom) {
    const heading = work.querySelector('.fandoms')
    if (!heading)
      return null
    const added = inserted(document.createElement('span'))
    added.append(newTagLink(name, hover, base))
    heading.append(separator(), added)
    return added
  }

  const list = work.querySelector(':scope > ul.tags')
  const rank = LIST_GROUPS.indexOf(type)
  if (!list || rank === -1)
    return null
  const item = inserted(document.createElement('li'))
  item.classList.add(TagType.toCSSClass(type))
  item.append(newTagLink(name, hover, base))
  const groupOf = (li: Element) => LIST_GROUPS.findIndex(t => li.classList.contains(TagType.toCSSClass(t)))
  const before = [...list.children].find(li => groupOf(li) > rank)
  if (before)
    before.before(item)
  else
    list.append(item)
  return item
}

/** A work page's `dt`/`dd` class for a type. */
function metaClass(type: TagType): string | undefined {
  return META_CLASSES.find(([t]) => t === type)?.[1]
}

/** Where in AO3's order a work page's `dt` or `dd` of tags comes, or -1 for one that isn't a tag group. */
function metaRank(el: Element): number {
  return el.classList.contains('tags') ? META_CLASSES.findIndex(([, c]) => el.classList.contains(c)) : -1
}

/**
 * Build a work page's `dt`/`dd` pair for `type`, holding `link`, before the
 * first tag group AO3 lists after it, or after the last one. Returns the list
 * item holding the link.
 */
function insertMetaGroup(meta: Element, type: TagType, link: HTMLAnchorElement): Element | null {
  const cls = metaClass(type)
  if (!cls)
    return null
  const rank = META_CLASSES.findIndex(([t]) => t === type)
  const dt = inserted(document.createElement('dt'))
  dt.classList.add(cls, 'tags')
  dt.textContent = `${TagType.toDisplayString(type)}:`
  const dd = inserted(document.createElement('dd'))
  dd.classList.add(cls, 'tags')
  const list = document.createElement('ul')
  list.className = 'commas'
  const item = document.createElement('li')
  item.append(link)
  list.append(item)
  dd.append(list)

  const groups = [...meta.children].filter(el => metaRank(el) !== -1)
  const later = groups.find(el => el.matches('dt') && metaRank(el) > rank)
  if (later)
    later.before(dt, dd)
  else if (groups.length > 0)
    groups.at(-1)!.after(dt, dd)
  else
    meta.prepend(dt, dd)
  return item
}

/**
 * Bring a work page's tag groups in line with the tags they now show: a group
 * of AO3's left with none is hidden, label and all, and every other group is
 * labelled as AO3 labels a group of its size, singular for one tag. AO3's own
 * label is kept while the count is still on the same side of one.
 */
function settleGroups(meta: Element): void {
  for (const dt of meta.querySelectorAll<HTMLElement>(':scope > dt.tags')) {
    const type = META_CLASSES[metaRank(dt)]?.[0]
    const dd = dt.nextElementSibling
    if (type === undefined || !dd?.matches('dd.tags'))
      continue
    const links = [...dd.querySelectorAll('a.tag')]
    const showing = links.filter(link => !isTagHidden(link)).length
    const built = dt.classList.contains(INSERTED_CLASS)
    if (!built && showing === 0) {
      hideElement(dt)
      hideElement(dd)
      continue
    }
    const own = links.filter(link => !link.closest(`.${ADDON_CLASS}`)).length
    if (!built && (showing > 1) === (own > 1))
      continue
    if (!built)
      dt.setAttribute(LABEL_ATTR, dt.textContent ?? '')
    dt.textContent = `${showing > 1 ? TagType.toPluralString(type) : TagType.toDisplayString(type)}:`
  }
}
