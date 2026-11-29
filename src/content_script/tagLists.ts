import { ADDON_CLASS } from '#common'

/**
 * Taking tags out of AO3's own tag lists, and putting hover text on them, in a
 * way a re-run can undo. Shared by the units that hide tags (`HideFilters`, for
 * Hide Tag rules) and replace them (`ConsolidateTags`, for synonyms).
 */

const HIDDEN_CLASS = `${ADDON_CLASS}--hidden-filter`
/** Marks the last still-visible `li` of a comma list, so it drops its comma. */
const LAST_VISIBLE_CLASS = `${ADDON_CLASS}--hidden-filter-last`
/** Wraps one of AO3's own comma separators in a fandom heading while it is hidden. */
const SEPARATOR_WRAP_CLASS = `${ADDON_CLASS}--hidden-sep`
/** A separator the extension inserted in a fandom heading, before a link it inserted. */
export const SEPARATOR_CLASS = `${ADDON_CLASS}--sep`
/** On an AO3 tag link given hover text: the title it had before, empty for none. */
const HOVER_ATTR = 'data-ao3e-hover-original'

/** The `li` a tag link sits in, when it's part of a tag list (never the blurb's own `li`). */
const TAG_ITEM_SELECTOR = 'ul.tags > li, ul.commas > li'

/** The list item a tag link sits in, or the link itself where a fandom heading lists its links bare. */
export function tagItem(link: Element): HTMLElement {
  return link.closest<HTMLElement>(TAG_ITEM_SELECTOR) ?? link as HTMLElement
}

/** Hide any element the way a tag is hidden, such as a filter sidebar row. */
export function hideElement(el: Element): void {
  el.classList.add(HIDDEN_CLASS)
}

/**
 * Hide a tag link: its whole list item when there is one, so its separator goes
 * too. Adds the list it sat in (a fandom heading, for a bare link) to `lists`,
 * for {@link settleTrailingCommas}.
 */
export function hideTagLink(link: Element, lists: Set<HTMLElement>): void {
  const item = tagItem(link)
  hideElement(item)
  if (item.parentElement)
    lists.add(item.parentElement)
}

/** Whether a tag link is hidden by {@link hideTagLink}. */
export function isTagHidden(link: Element): boolean {
  return tagItem(link).classList.contains(HIDDEN_CLASS)
}

/**
 * Put the separators right in each list after tags were hidden or inserted,
 * whichever unit did it.
 *
 * A list AO3 draws the separators of with `li:after` suppresses it on the last
 * child, which may now be hidden, leaving a dangling comma: the last item still
 * showing is marked so it drops its comma too. A fandom heading lists its links
 * bare, with commas as text between them: a comma shows only after a link that
 * shows and before another that does.
 */
export function settleTrailingCommas(lists: Iterable<HTMLElement>): void {
  for (const list of lists) {
    if (!list.matches('ul, ol')) {
      settleHeading(list)
      continue
    }
    const items = Array.from(list.children)
    for (const item of items)
      item.classList.remove(LAST_VISIBLE_CLASS)
    items.filter(item => !item.classList.contains(HIDDEN_CLASS)).at(-1)?.classList.add(LAST_VISIBLE_CLASS)
  }
}

/** The tag link a node of a fandom heading stands for: the link, or a wrapper the extension put around one. */
function headingLink(node: Node): Element | null {
  if (!(node instanceof Element) || node.classList.contains(SEPARATOR_CLASS))
    return null
  return node.matches('a.tag') ? node : node.querySelector('a.tag')
}

function settleHeading(heading: HTMLElement): void {
  unwrapSeparators(heading)
  const nodes = Array.from(heading.childNodes)
  const shows = (node: Node) => {
    const link = headingLink(node)
    return !!link && !(node as Element).classList.contains(HIDDEN_CLASS) && !link.classList.contains(HIDDEN_CLASS)
  }
  const lastShown = nodes.findLastIndex(shows)
  let afterShown = false
  nodes.forEach((node, at) => {
    if (headingLink(node)) {
      afterShown = shows(node)
      return
    }
    const inserted = node instanceof Element && node.classList.contains(SEPARATOR_CLASS)
    if (!inserted && !(node.nodeType === Node.TEXT_NODE && node.textContent!.includes(',')))
      return
    const show = afterShown && at < lastShown
    afterShown = false
    if (inserted) {
      (node as Element).classList.toggle(HIDDEN_CLASS, !show)
    }
    else if (!show) {
      const wrap = document.createElement('span')
      wrap.className = `${SEPARATOR_WRAP_CLASS} ${HIDDEN_CLASS}`
      node.replaceWith(wrap)
      wrap.append(node)
    }
  })
}

/** Put back the fandom headings' own separators that {@link settleHeading} wrapped to hide. */
function unwrapSeparators(root: ParentNode): void {
  for (const wrap of root.querySelectorAll(`.${SEPARATOR_WRAP_CLASS}`))
    wrap.replaceWith(...wrap.childNodes)
}

/** Put every tag hidden under `root` back. */
export function unhideTags(root: ParentNode): void {
  unwrapSeparators(root)
  for (const el of root.querySelectorAll(`.${HIDDEN_CLASS}`))
    el.classList.remove(HIDDEN_CLASS)
  for (const el of root.querySelectorAll(`.${LAST_VISIBLE_CLASS}`))
    el.classList.remove(LAST_VISIBLE_CLASS)
}

/** Give one of AO3's links hover text, such as a tag's or a work title's, remembering what it had. */
export function setTagHover(link: Element, text: string): void {
  if (!link.hasAttribute(HOVER_ATTR))
    link.setAttribute(HOVER_ATTR, link.getAttribute('title') ?? '')
  link.setAttribute('title', text)
}

/**
 * Take what these helpers put on AO3's own markup back off it under `root`,
 * for a copy kept as AO3 served it: the hover text, and the wrappers around
 * hidden separators. The classes are left to the caller, which strips every
 * class of the extension's.
 */
export function restoreTagLists(root: ParentNode): void {
  unwrapSeparators(root)
  restoreTagHovers(root)
}

/** Undo every {@link setTagHover} under `root`. */
export function restoreTagHovers(root: ParentNode): void {
  for (const link of root.querySelectorAll(`[${HOVER_ATTR}]`)) {
    const original = link.getAttribute(HOVER_ATTR)
    if (original)
      link.setAttribute('title', original)
    else
      link.removeAttribute('title')
    link.removeAttribute(HOVER_ATTR)
  }
}
