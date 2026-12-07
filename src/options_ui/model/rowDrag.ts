/**
 * Dragging a row of a `ListFrame` to a new place: the row the pointer points
 * at and which side of it the dragged row would land on, where that puts the
 * dragged row in the whole list, and how fast the list scrolls while the
 * pointer is held near one of its edges.
 *
 * The rows stay put while one is dragged, and the drop is named by the row it
 * lands beside rather than by a slot between rows, so it stays exact when the
 * list shown is a search's: rows the search hides between two shown ones
 * stay above the bottom of the upper and below the top of the lower.
 */

/** How near an edge of the list, in px, the pointer starts it scrolling. */
export const ROW_DRAG_EDGE = 32

/** The most the list scrolls in a frame, in px, with the pointer on or past an edge. */
export const ROW_DRAG_MAX_SPEED = 12

export type DropSide = 'before' | 'after'

/** The row a drag would land beside, by its key, and on which side of it. */
export interface DropTarget {
  key: string
  side: DropSide
}

/** A row on screen, between `top` and `bottom` in the pointer's coordinates. */
export interface RowBox {
  key: string
  top: number
  bottom: number
}

/**
 * Where a row dragged to a pointer at `y` would land among `rows`, given top
 * to bottom: beside the last row whose top the pointer is at or below (the
 * first row, above them all), before it in its top half and after it in its
 * bottom half. Nothing while the pointer is on the dragged row itself.
 */
export function dropTarget(rows: readonly RowBox[], dragged: string, y: number): DropTarget | null {
  const row = rows.findLast(r => r.top <= y) ?? rows[0]
  if (!row || row.key === dragged)
    return null
  return { key: row.key, side: y < (row.top + row.bottom) / 2 ? 'before' : 'after' }
}

/**
 * The place in the whole list of the row at `from` once it is moved to the
 * `side` of the row at `to`, or null where that moves nothing.
 */
export function dropPlace(from: number, to: number, side: DropSide): number | null {
  const place = (to < from ? to : to - 1) + (side === 'after' ? 1 : 0)
  return to === from || place === from ? null : place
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
