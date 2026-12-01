import MdiTagMultipleOutline from '~icons/mdi/tag-multiple-outline.jsx'

import React from '#dom'

import { toolbarButton } from './floatingToolbar.tsx'

/** The pill's `data-ao3e-action`. */
export const ORIGINAL_TAGS_ACTION = 'original-tags'

/**
 * The floating toolbar's pill that switches every work's tags between how AO3
 * lists them and how the reader's tag sets and Hide Tag rules change them.
 * `showing` is whether the original tags show now. A press flips the pill at
 * once and hands the new state to `toggle`, which may refuse it by returning
 * false, when there's nowhere to write it.
 */
export function originalTagsButton(showing: boolean, toggle: (showOriginal: boolean) => boolean | void): HTMLButtonElement {
  let on = showing
  const button = toolbarButton(<MdiTagMultipleOutline />, '', '', ORIGINAL_TAGS_ACTION)
  const text = button.lastElementChild!

  const sync = () => {
    // aria-pressed reads as the original tags showing.
    button.setAttribute('aria-pressed', String(on))
    text.textContent = on ? 'Show changed tags' : 'Show original tags'
    const label = on
      ? 'Show each work\'s tags as tag sets and Hide Tag rules change them'
      : 'Show each work\'s tags as AO3 lists them, before tag sets and Hide Tag rules change them'
    button.title = label
    button.setAttribute('aria-label', label)
  }

  button.addEventListener('click', () => {
    if (toggle(!on) === false)
      return
    on = !on
    sync()
  })
  sync()
  return button
}
