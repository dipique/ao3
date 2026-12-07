import type { BaseLogger, Options } from '#common'

import { logger } from '#common'

import type { UnitFacts } from './runPlan.ts'

/** The owner of what a unit draws inside a search view, which the view takes down with itself. */
export const VIEW_OWNER = 'searchView'

/** The attribute naming the unit a node was drawn by, on each top-level node a unit inserts. */
const OWNER_ATTR = 'data-ao3e-unit'

/** Mark `el` as drawn by `owner`, so `owner`'s clean takes it down ({@link sweepOwned}). */
export function stampOwner<T extends Element>(el: T, owner: string): T {
  el.setAttribute(OWNER_ATTR, owner)
  return el
}

/** Remove every node `owner` drew in `root`. */
export function sweepOwned(owner: string, root: ParentNode = document): void {
  for (const el of root.querySelectorAll(`[${OWNER_ATTR}="${CSS.escape(owner)}"]`))
    el.remove()
}

/**
 * One feature on an AO3 page. `K` is the option keys it reads: `this.options`
 * holds only those, so reading another fails the type check, and the run
 * re-runs the unit when one of them changes. A unit declares them by extending
 * {@link unitReading} rather than this class.
 */
export class Unit<K extends keyof Options = never> {
  /** The option keys the unit reads ({@link unitReading}). */
  static reads: readonly (keyof Options)[] = []
  /**
   * The units this one re-runs with: whenever one of them re-runs, so does this.
   * A unit that reads what another draws follows it; so does a unit that changes
   * nodes another copies as AO3 drew them, which follows the copier.
   */
  static get follows(): readonly UnitClass[] { return [] }

  options: Pick<Options, K>
  /**
   * DOM subtree a unit scans in `ready()`. Defaults to the whole document (the
   * normal page-load run); the Marked-for-Later search view passes its results
   * container so the same blurb enhancements can decorate freshly scraped works.
   */
  protected root: ParentNode

  constructor(options: Pick<Options, K>, root: ParentNode = document) {
    this.options = options
    this.root = root
  }

  static get logger(): BaseLogger { return logger.child(this.name) }
  get logger(): BaseLogger { return (this.constructor as typeof Unit).logger }
  static get name(): string { return 'Unit' }
  get name(): string { return (this.constructor as typeof Unit).name }

  /** Take down what the unit drew. The base removes every node it stamped ({@link own}). */
  static async clean(): Promise<void> {
    sweepOwned(this.name)
  }

  /**
   * Whose name the nodes this instance draws carry: the unit's own on the page,
   * and the search view's for an instance decorating a view, whose subtree
   * belongs to the view and goes with it.
   */
  get owner(): string { return this.root === document ? this.name : VIEW_OWNER }

  /** Stamp a top-level node this unit inserts, so its `clean()` takes it down. */
  protected own<T extends Element>(el: T): T {
    return stampOwner(el, this.owner)
  }

  get enabled(): boolean { return false }
  async ready(): Promise<void> {}

  /** Show that the marks of `works` changed, without re-running. A unit without it is re-run instead. */
  marksChanged?(works: ReadonlySet<string>): void
}

/** A unit class, whatever keys it reads. */
export type UnitClass = typeof Unit<any>

/** A base for a unit that reads `reads` of the options, and nothing else. */
export function unitReading<const K extends keyof Options>(...reads: K[]) {
  return class extends Unit<K> {
    static override reads: readonly (keyof Options)[] = reads
  }
}

/** What the run planner knows of `U`. */
export function unitFacts(U: UnitClass): UnitFacts {
  return {
    name: U.name,
    reads: U.reads,
    follows: U.follows.map(f => f.name),
    patchesMarks: typeof U.prototype.marksChanged === 'function',
  }
}
