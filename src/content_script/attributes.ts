/**
 * Taking what the extension put on AO3's own elements back off them. An
 * attribute left empty once ours is gone goes too, so the element ends up as
 * AO3 served it.
 */

/** Take `names` off `el`'s classes. */
export function dropClasses(el: Element, ...names: string[]): void {
  el.classList.remove(...names)
  if (el.getAttribute('class') === '')
    el.removeAttribute('class')
}

/** Take `className`, and the inline style `props` put on with it, off every element under `root` that has it. */
export function undoClass(className: string, props: readonly string[] = [], root: ParentNode = document): void {
  for (const el of root.querySelectorAll(`.${className}`)) {
    dropClasses(el, className)
    if (el instanceof HTMLElement && props.length)
      dropStyles(el, ...props)
  }
}

/** Take `props` off `el`'s inline style. */
export function dropStyles(el: HTMLElement, ...props: string[]): void {
  for (const prop of props)
    el.style.removeProperty(prop)
  // Asked of the attribute, not of `el.style`: Chrome writes a style change to
  // the attribute when the attribute is next read, so an attribute removed
  // unread comes back, empty, at that write.
  if (el.getAttribute('style') === '')
    el.removeAttribute('style')
}
