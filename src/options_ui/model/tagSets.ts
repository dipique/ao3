import type { TagSet } from '../../common/tagSets.ts'

import { TAG_SET_ACTIONS } from '../../common/tagSets.ts'
import { filterRows } from './listView.ts'

/** The Tag sets row's list of sets: what each row shows, and moving, deleting and searching the sets. */

/** What makes two sets the same set: their action and lists, in order. */
function contents(set: TagSet): string {
  return JSON.stringify([set.action, set.inputs, set.outputs.map(o => [o.name, o.type ?? null])])
}

/**
 * Where `set` is in `sets` now, which can change while the dialog is open,
 * through sync or another page: the set itself, or failing that the first with
 * the same contents. Null when it's gone.
 */
export function findSet(sets: readonly TagSet[], set: TagSet): number | null {
  const at = sets.indexOf(set)
  if (at !== -1)
    return at
  const same = contents(set)
  const found = sets.findIndex(s => contents(s) === same)
  return found === -1 ? null : found
}

/** What a row of the list shows for a set: its action, its inputs and its outputs. */
export function setRow(set: TagSet): { action: string, inputs: string, outputs: string } {
  const action = Object.hasOwn(TAG_SET_ACTIONS, set.action) ? TAG_SET_ACTIONS[set.action].label : set.action
  return { action, inputs: set.inputs.join(', '), outputs: set.outputs.map(o => o.name).join(', ') }
}

/** `sets` without the set at `at`. */
export function withoutSet(sets: readonly TagSet[], at: number): TagSet[] {
  return sets.filter((_, i) => i !== at)
}

/**
 * `sets` with the set at `at` moved `delta` places, which changes the order
 * they apply in; `sets` itself when the move would leave the list, so there's
 * nothing to write.
 */
export function moveSet(sets: TagSet[], at: number, delta: number): TagSet[] {
  const to = at + delta
  if (at < 0 || at >= sets.length || to < 0 || to >= sets.length)
    return sets
  const next = [...sets]
  next.splice(to, 0, ...next.splice(at, 1))
  return next
}

/** The places in `sets` of the sets a search keeps: those whose action, inputs or outputs hold every term. */
export function shownSets(sets: readonly TagSet[], query: string): number[] {
  const places = sets.map((_, at) => at)
  return filterRows(places, query, (at) => {
    const set = sets[at]!
    return [setRow(set).action, ...set.inputs, ...set.outputs.map(o => o.name)]
  })
}

export const SET_ORDER_OFF = 'Drag to move while searching'

/**
 * Why the sets' Move up and Move down are inert, or null while they are live:
 * under a search, moving a set past its neighbour in the list shown could pass
 * others hidden between them. A drag names the set it lands beside, so it
 * stays live.
 */
export function setOrderOff(query: string): string | null {
  return query.trim() ? SET_ORDER_OFF : null
}
