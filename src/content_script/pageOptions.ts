import type { Options } from '#common'

import { sameValue } from './runPlan.ts'

/**
 * The page's one options object, which every unit is built with. A run puts
 * what changed into it rather than handing out a new one, so a unit that the
 * run leaves standing reads today's values as surely as one built afresh.
 *
 * A key whose stored value is unchanged keeps the object it holds: units edit
 * some of these in place before writing them (a mark goes into `workMarks` this
 * way), and a reader holding the object sees the edit.
 */
let current: Options | null = null

/** The live options of this page. Only valid once the first run has read them. */
export function pageOptions(): Options {
  if (!current)
    throw new Error('The page options are read before the first run has loaded them')
  return current
}

/** Bring the page options up to `next`, replacing only the keys whose value changed. */
export function applyOptions(next: Partial<Options>): void {
  if (!current) {
    current = { ...next } as Options
    return
  }
  const target = current as unknown as Record<string, unknown>
  for (const [key, value] of Object.entries(next)) {
    if (!sameValue(target[key], value))
      target[key] = value
  }
}
