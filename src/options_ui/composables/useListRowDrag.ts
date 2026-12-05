import type { Ref } from 'vue'

import { dropSlot, moveGroupKey } from '#content_script/searchView/groupOrder.ts'

import { edgeScroll } from '../model/rowDrag.ts'

export interface ListRowDrag {
  /** The `data-list-row` of the row being dragged, or null with no drag under way. */
  dragging: Readonly<Ref<string | null>>
  /** The rows' `data-list-row`s in the order the drag shows them, or null with no drag under way ({@link arrangeRows}). */
  order: Readonly<Ref<readonly string[] | null>>
  /** Start dragging the row with this `data-list-row` by its grip, from the grip's `pointerdown`. */
  start: (event: PointerEvent, key: string) => void
  /** End the drag with the rows where they were, such as when the list changes under it. */
  cancel: () => void
}

/**
 * Drag a `ListFrame`'s rows by their grips. As the pointer moves, the dragged
 * row takes the place {@link dropSlot} gives it, and `drop` is told the key of
 * the row and its new place among the rows once it is let go somewhere new.
 * Held near the top or bottom of a list that scrolls, the list scrolls.
 * Escape, or a cancelled pointer, ends the drag with the rows where they were.
 *
 * The list's row container holds the pointer, since it stays put while the
 * rows move inside it.
 */
export function useListRowDrag(drop: (key: string, to: number) => void): ListRowDrag {
  const dragging = shallowRef<string | null>(null)
  const order = shallowRef<readonly string[] | null>(null)
  let finish: ((commit: boolean) => void) | null = null

  function start(event: PointerEvent, key: string) {
    const list = (event.currentTarget as HTMLElement | null)?.closest('[data-list-row]')?.parentElement
    if (event.button !== 0 || finish || !list)
      return
    event.preventDefault()
    const view = list.closest<HTMLElement>('[data-list-body]')
    const rows = () => [...list.children].filter((el): el is HTMLElement => el instanceof HTMLElement && el.dataset.listRow !== undefined)
    const from = rows().findIndex(row => row.dataset.listRow === key)
    let y = event.clientY

    function place() {
      const shown = rows()
      const keys = shown.map(row => row.dataset.listRow!)
      const at = keys.indexOf(key)
      if (at === -1)
        return
      const mids = shown.map((row) => {
        const box = row.getBoundingClientRect()
        return box.top + box.height / 2
      })
      const slot = dropSlot(mids, at, y)
      if (slot !== at)
        order.value = moveGroupKey(keys, keys, key, slot)
    }

    let frame = 0
    function scroll() {
      if (view) {
        const { top, bottom } = view.getBoundingClientRect()
        const by = edgeScroll(y, top, bottom)
        if (by !== 0 && view.scrollHeight > view.clientHeight) {
          view.scrollTop += by
          place()
        }
      }
      frame = requestAnimationFrame(scroll)
    }

    const moved = (e: PointerEvent) => {
      y = e.clientY
      place()
    }
    const released = () => finish?.(true)
    const cancelled = () => finish?.(false)
    const escaped = (e: KeyboardEvent) => {
      if (e.key !== 'Escape')
        return
      e.preventDefault()
      e.stopPropagation()
      finish?.(false)
    }

    finish = (commit) => {
      finish = null
      cancelAnimationFrame(frame)
      list.removeEventListener('pointermove', moved)
      list.removeEventListener('pointerup', released)
      list.removeEventListener('pointercancel', cancelled)
      list.removeEventListener('lostpointercapture', released)
      window.removeEventListener('keydown', escaped, true)
      if (list.hasPointerCapture(event.pointerId))
        list.releasePointerCapture(event.pointerId)
      list.style.removeProperty('cursor')
      const to = order.value?.indexOf(key) ?? -1
      dragging.value = null
      order.value = null
      if (commit && to !== -1 && to !== from)
        drop(key, to)
    }

    list.setPointerCapture(event.pointerId)
    list.style.cursor = 'grabbing'
    list.addEventListener('pointermove', moved)
    list.addEventListener('pointerup', released)
    list.addEventListener('pointercancel', cancelled)
    list.addEventListener('lostpointercapture', released)
    window.addEventListener('keydown', escaped, true)
    dragging.value = key
    frame = requestAnimationFrame(scroll)
  }

  const cancel = () => finish?.(false)
  onScopeDispose(cancel)

  return { dragging, order, start, cancel }
}
