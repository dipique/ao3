import { ADDON_CLASS, markForm } from '#common'
import { pageToken } from '#content_script/markForLater.js'

/**
 * AO3's own Mark for Later / Mark as Read buttons on a page: `button_to` forms
 * that POST and redirect, so pressing one loads the page again. A work page has
 * one in its header, and "Mark as Read" again at its foot while the work is on
 * the reader's list.
 */

/** AO3's mark forms, either direction. */
export const MARK_FORM_SELECTOR = 'form.button_to[action*="/mark_as_read"], form.button_to[action*="/mark_for_later"]'

/** On the foot's button while the work is off the list, where AO3 draws none. */
const GONE_CLASS = `${ADDON_CLASS}--mark-button-gone`

/** The work id and direction a mark form represents, or null if it isn't one. */
export function parseMarkForm(form: HTMLFormElement): { id: string, read: boolean } | null {
  // getAttribute, not `.action`: the property resolves to an absolute URL, and a
  // relative attribute is what AO3 actually emits.
  const action = form.getAttribute('action') ?? ''
  const match = action.match(/\/works\/(\d+)\/(mark_as_read|mark_for_later)/)
  if (!match)
    return null
  return { id: match[1]!, read: match[2] === 'mark_as_read' }
}

/**
 * Make AO3's buttons for a work say what a reload would, once a background
 * request has put it on Marked for Later (`saved`) or taken it off: the
 * header's offers the other direction, and the foot's shows only while the work
 * is on the list. A work saved from a page that loaded with no button at its
 * foot gets none there until the next load.
 */
export function showSavedState(workId: string, saved: boolean): void {
  const token = pageToken()
  for (const form of document.querySelectorAll<HTMLFormElement>(MARK_FORM_SELECTOR)) {
    if (parseMarkForm(form)?.id !== workId)
      continue
    const foot = form.closest('#feedback li')
    if (foot) {
      foot.classList.toggle(GONE_CLASS, !saved)
      continue
    }
    form.setAttribute('action', markForm(workId, !saved).path)
    const button = form.querySelector('button')
    if (button)
      button.textContent = saved ? 'Mark as Read' : 'Mark for Later'
    // The form's own token may be good for its first action alone; the page's is good for any.
    const field = form.querySelector<HTMLInputElement>('input[name="authenticity_token"]')
    if (field && token)
      field.value = token
  }
}
