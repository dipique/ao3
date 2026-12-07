/**
 * The order a page's runs happen in: one at a time, each asked for by changes
 * that are folded into a batch while it waits.
 *
 * An ask waits `delay` ms for more, so a burst of changes makes one run. A run
 * asked for while another is under way starts when that one finishes, however
 * many asks came in meanwhile. The batch a run is given is everything asked for
 * since the last run started.
 *
 * Import-free, so it loads under a plain `node --test`.
 */
export interface RunQueue<B> {
  /** Fold `batch` into the next run, and start it once `delay` ms pass with no further ask. */
  ask: (batch: B) => void
  /** Start a run now, or as soon as the one under way finishes. */
  start: () => void
}

export interface RunQueueClock {
  setTimeout: (fn: () => void, ms: number) => unknown
  clearTimeout: (id: any) => void
}

export interface RunQueueOptions<B> {
  delay: number
  run: (batch: B) => Promise<void>
  merge: (into: B, more: B) => B
  empty: () => B
  clock?: RunQueueClock
  onError?: (error: unknown) => void
}

export function createRunQueue<B>({ delay, run, merge, empty, clock = globalThis, onError }: RunQueueOptions<B>): RunQueue<B> {
  let pending = empty()
  let timer: unknown = null
  let running = false
  let due = false

  function fire(): void {
    timer = null
    if (running) {
      due = true
      return
    }
    void next()
  }

  async function next(): Promise<void> {
    due = false
    running = true
    const batch = pending
    pending = empty()
    try {
      await run(batch)
    }
    catch (error) {
      onError?.(error)
    }
    finally {
      running = false
    }
    if (due)
      void next()
  }

  return {
    ask(batch) {
      pending = merge(pending, batch)
      if (timer !== null)
        clock.clearTimeout(timer)
      timer = clock.setTimeout(fire, delay)
    },
    start() {
      if (timer !== null) {
        clock.clearTimeout(timer)
        timer = null
      }
      fire()
    },
  }
}
