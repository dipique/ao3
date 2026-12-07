/**
 * What a run of the page has to do about the option changes it was asked for.
 *
 * Pure, and imports nothing from the DOM side, so it loads under a plain
 * `node --test`.
 */

import type { WorkMarks } from '../common/workMarks.ts'

import { markMembershipChange } from '../common/workMarks.ts'

/** Whether two stored values hold the same content: what storage would keep of them, compared. */
export function sameValue(a: unknown, b: unknown): boolean {
  if (Object.is(a, b))
    return true
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null)
    return false
  if (Array.isArray(a) !== Array.isArray(b))
    return false
  if (Array.isArray(a)) {
    const other = b as unknown[]
    return a.length === other.length && a.every((v, i) => sameValue(v, other[i]))
  }
  const ka = Object.keys(a)
  const kb = Object.keys(b)
  if (ka.length !== kb.length)
    return false
  const bo = b as Record<string, unknown>
  return ka.every(k => Object.hasOwn(bo, k) && sameValue((a as Record<string, unknown>)[k], bo[k]))
}

/**
 * The keys of a batch of heard changes that really changed: those whose value
 * before the batch differs from the value now stored. `previous` holds each key
 * the batch heard about, with its value from before the first change to it.
 */
export function changedKeys<O extends object>(previous: Partial<O>, next: O): Set<keyof O> {
  const changed = new Set<keyof O>()
  for (const key of Object.keys(previous) as (keyof O)[]) {
    if (!sameValue(previous[key], next[key]))
      changed.add(key)
  }
  return changed
}

const MARKS_KEY = 'workMarks'

/**
 * A batch's change to the mark table, told apart: when only which works carry
 * which mark changed (or a work's progress), the table leaves the changed keys
 * and those works are named instead, for {@link planRun}. Anything else about
 * the table changing stays a change to it.
 */
export function separateMarks(
  changed: ReadonlySet<string>,
  previous: { workMarks?: WorkMarks },
  next: { workMarks: WorkMarks },
): { changed: Set<string>, marks: string[] | null } {
  const before = previous.workMarks
  const marks = changed.has(MARKS_KEY) && before ? markMembershipChange(before, next.workMarks) : null
  const rest = new Set(changed)
  if (marks)
    rest.delete(MARKS_KEY)
  return { changed: rest, marks }
}

/** What the planner needs to know of a unit. */
export interface UnitFacts {
  name: string
  /** The option keys it reads. */
  reads: readonly string[]
  /** The units it must re-run with: whenever one of these re-runs, so does it. */
  follows: readonly string[]
  /** It can show a mark set or cleared on a work without re-running. */
  patchesMarks: boolean
}

export interface RunPlan {
  /** The units to clean and redraw, in registry order. */
  units: string[]
  /** The works whose marks changed, for the units that patch them; null when no mark was set or cleared. */
  marks: string[] | null
}

/**
 * Which units a run re-runs, given the keys that changed (null on the first
 * run, when everything does) and the works whose marks were set or cleared
 * (null when none were; `changed` then leaves out the mark table, see
 * `markMembershipChange`).
 *
 * A unit re-runs when it reads a changed key, or reads the marks and cannot
 * patch them when a mark changes; and with it, every unit that follows it, all
 * the way down.
 */
export function planRun(changed: ReadonlySet<string> | null, units: readonly UnitFacts[], marks: string[] | null): RunPlan {
  if (!changed)
    return { units: units.map(u => u.name), marks }
  const affected = new Set<string>()
  for (const u of units) {
    if (u.reads.some(key => changed.has(key)) || (marks && !u.patchesMarks && u.reads.includes(MARKS_KEY)))
      affected.add(u.name)
  }
  let grew = affected.size > 0
  while (grew) {
    grew = false
    for (const u of units) {
      if (!affected.has(u.name) && u.follows.some(name => affected.has(name))) {
        affected.add(u.name)
        grew = true
      }
    }
  }
  const ordered = units.filter(u => affected.has(u.name))
  return { units: ordered.map(u => u.name), marks }
}

/** A unit as {@link handOutMarks} sees it. */
interface MarksHook { marksChanged?: (works: ReadonlySet<string>) => void }

/**
 * Tell each live unit the run did not re-run that the marks of `works` changed.
 * A unit whose hook fails is reported to `failed`, and the rest still hear.
 */
export function handOutMarks(works: ReadonlySet<string>, units: Iterable<[string, MarksHook]>, rerun: readonly string[], failed: (name: string, error: unknown) => void): void {
  for (const [name, unit] of units) {
    if (rerun.includes(name))
      continue
    try {
      unit.marksChanged?.(works)
    }
    catch (error) {
      failed(name, error)
    }
  }
}
