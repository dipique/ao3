import type { Ref } from 'vue'

import type { DropTarget } from '../model/rowDrag.ts'

import { dropTarget, edgeScroll } from '../model/rowDrag.ts'

export interface ListRowDrag {
  /** The `data-list-row` of the row being dragged, or null with no drag under way. */
  dragging: Readonly<Ref<string | null>>
  /** The row the dragged row would land beside, and on which side ({@link dropTarget}), or null with none. */
  target: Readonly<Ref<DropTarget | null>>
  /** Start dragging the row with this `data-list-row` by its grip, from the grip's `pointerdown`. */
  start: (event: PointerEvent, key: string) => void
  /** End the drag with the rows where they were, such as when the list changes under it. */
  cancel: () => void
}

/**
 * Drag a `ListFrame`'s rows by their grips. The rows stay put; as the pointer
 * moves, `target` names the row the dragged one would land beside, and `drop`
 * is told the dragged row's key and that target once it is let go on one.
 * Held near the top or bottom of a list that scrolls, the list scrolls.
 * Escape, or a cancelled pointer, ends the drag with nothing dropped.
 *
 * The list's row container holds the pointer, since it stays put while the
 * list scrolls inside its frame.
 */
export function useListRowDrag(drop: (key: string, target: DropTarget) => void): ListRowDrag {
  const dragging = shallowRef<string | null>(null)
  const target = shallowRef<DropTarget | null>(null)
  let finish: ((commit: boolean) => void) | null = null

  function start(event: PointerEvent, key: string) {
    const list = (event.currentTarget as HTMLElement | null)?.closest('[data-list-row]')?.parentElement
    if (event.button !== 0 || finish || !list)
      return
    event.preventDefault()
    const view = list.closest<HTMLElement>('[data-list-body]')
    let y = event.clientY

    const aim = () => {
      const boxes = [...list.children]
        .filter((el): el is HTMLElement => el instanceof HTMLElement && el.dataset.listRow !== undefined)
        .map((row) => {
          const { top, bottom } = row.getBoundingClientRect()
          return { key: row.dataset.listRow!, top, bottom }
        })
      const next = dropTarget(boxes, key, y)
      if (next?.key !== target.value?.key || next?.side !== target.value?.side)
        target.value = next
    }

    let frame = 0
    function scroll() {
      if (view) {
        const { top, bottom } = view.getBoundingClientRect()
        const by = edgeScroll(y, top, bottom)
        if (by !== 0 && view.scrollHeight > view.clientHeight) {
          view.scrollTop += by
          aim()
        }
      }
      frame = requestAnimationFrame(scroll)
    }

    const moved = (e: PointerEvent) => {
      y = e.clientY
      aim()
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
      const landed = target.value
      dragging.value = null
      target.value = null
      if (commit && landed)
        drop(key, landed)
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

  return { dragging, target, start, cancel }
}
