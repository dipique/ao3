/**
 * Dragging a row of a `ListFrame` to a new place: the rows in the order the
 * drag shows them, and how fast the list scrolls while the pointer is held
 * near one of its edges. Where the dragged row goes is the search view's
 * `dropSlot`, so the two drags behave alike.
 */

/** How near an edge of the list, in px, the pointer starts it scrolling. */
export const ROW_DRAG_EDGE = 32

/** The most the list scrolls in a frame, in px, with the pointer on or past an edge. */
export const ROW_DRAG_MAX_SPEED = 12

/**
 * `rows` in `order`, the keys of the rows as the drag shows them; `rows`
 * themselves with no drag under way. A row whose key `order` lacks, such as
 * one added while the drag was under way, goes last.
 */
export function arrangeRows<T>(rows: readonly T[], key: (row: T) => string, order: readonly string[] | null): readonly T[] {
  if (!order)
    return rows
  const place = new Map(order.map((k, i) => [k, i]))
  return rows
    .map((row, i) => ({ row, at: place.get(key(row)) ?? order.length + i }))
    .sort((a, b) => a.at - b.at)
    .map(({ row }) => row)
}

/**
 * How far to scroll the list this frame for a pointer at `y`, the list's view
 * running from `top` to `bottom`: up (negative) within {@link ROW_DRAG_EDGE}
 * of the top, down within it of the bottom, faster the nearer the edge, and
 * still between. A view too short for both zones splits at its middle.
 */
export function edgeScroll(y: number, top: number, bottom: number): number {
  const zone = Math.min(ROW_DRAG_EDGE, (bottom - top) / 2)
  if (zone <= 0)
    return 0
  const speed = (into: number) => Math.round(ROW_DRAG_MAX_SPEED * Math.min(1, Math.max(0, 1 - into / zone)))
  if (y < top + zone)
    return -speed(y - top)
  if (y > bottom - zone)
    return speed(bottom - y)
  return 0
}
