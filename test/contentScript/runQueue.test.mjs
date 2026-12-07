import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import { createRunQueue } from '../../src/content_script/runQueue.ts'

const DELAY = 500

/** A clock the test moves by hand: `advance` fires every timer that falls due. */
function manualClock() {
  let now = 0
  let nextId = 1
  const timers = new Map()
  return {
    setTimeout(fn, ms) {
      const id = nextId++
      timers.set(id, { at: now + ms, fn })
      return id
    },
    clearTimeout(id) {
      timers.delete(id)
    },
    async advance(ms) {
      const until = now + ms
      for (;;) {
        const due = [...timers.entries()].filter(([, t]) => t.at <= until).sort((a, b) => a[1].at - b[1].at)[0]
        if (!due)
          break
        const [id, t] = due
        timers.delete(id)
        now = t.at
        t.fn()
        await settle()
      }
      now = until
      await settle()
    },
  }
}

function settle() {
  return new Promise(resolve => setImmediate(resolve))
}

/** A run the test finishes by hand, recording each batch it was given. */
function heldRuns() {
  const batches = []
  const pending = []
  let active = 0
  let most = 0
  return {
    batches,
    get active() { return active },
    get most() { return most },
    run(batch) {
      batches.push(batch)
      active++
      most = Math.max(most, active)
      return new Promise((resolve) => {
        pending.push(() => {
          active--
          resolve()
        })
      })
    },
    finish() {
      pending.shift()()
      return settle()
    },
  }
}

function joinSets(a, b) {
  return new Set([...a, ...b])
}

function queueFor(runs, clock) {
  return createRunQueue({ delay: DELAY, run: b => runs.run(b), merge: joinSets, empty: () => new Set(), clock })
}

describe('createRunQueue', () => {
  test('a run asked for while another is still under way waits for it to finish', async () => {
    const clock = manualClock()
    const runs = heldRuns()
    const queue = queueFor(runs, clock)
    queue.ask(new Set(['a']))
    await clock.advance(DELAY)
    assert.equal(runs.active, 1)
    queue.ask(new Set(['b']))
    await clock.advance(DELAY * 3)
    assert.equal(runs.active, 1, 'the second run started while the first was still awaiting')
    await runs.finish()
    assert.equal(runs.active, 1)
    assert.equal(runs.most, 1)
    assert.deepEqual(runs.batches.map(b => [...b]), [['a'], ['b']])
  })

  test('any number of asks during a run make one run after it, with every change heard', async () => {
    const clock = manualClock()
    const runs = heldRuns()
    const queue = queueFor(runs, clock)
    queue.start()
    await settle()
    for (const key of ['a', 'b', 'c']) {
      queue.ask(new Set([key]))
      await clock.advance(DELAY * 2)
    }
    await runs.finish()
    await clock.advance(DELAY * 2)
    assert.equal(runs.batches.length, 2)
    assert.deepEqual([...runs.batches[1]], ['a', 'b', 'c'])
  })

  test('asks closer together than the delay make one run, once the delay has passed after the last', async () => {
    const clock = manualClock()
    const runs = heldRuns()
    const queue = queueFor(runs, clock)
    queue.ask(new Set(['a']))
    await clock.advance(DELAY - 1)
    queue.ask(new Set(['b']))
    await clock.advance(DELAY - 1)
    assert.equal(runs.batches.length, 0)
    await clock.advance(1)
    assert.deepEqual(runs.batches.map(b => [...b]), [['a', 'b']])
  })

  test('an ask during a run whose delay has not passed when the run ends waits out its delay', async () => {
    const clock = manualClock()
    const runs = heldRuns()
    const queue = queueFor(runs, clock)
    queue.start()
    await settle()
    queue.ask(new Set(['a']))
    await runs.finish()
    assert.equal(runs.batches.length, 1)
    await clock.advance(DELAY)
    assert.deepEqual(runs.batches.map(b => [...b]), [[], ['a']])
  })

  test('start runs at once with an empty batch, and nothing more follows it', async () => {
    const clock = manualClock()
    const runs = heldRuns()
    const queue = queueFor(runs, clock)
    queue.start()
    await settle()
    assert.deepEqual(runs.batches.map(b => [...b]), [[]])
    await runs.finish()
    await clock.advance(DELAY * 4)
    assert.equal(runs.batches.length, 1)
  })

  test('a run that fails is reported, and the queue goes on to the next', async () => {
    const clock = manualClock()
    const errors = []
    let calls = 0
    const queue = createRunQueue({
      delay: DELAY,
      run: async () => {
        calls++
        if (calls === 1)
          throw new Error('boom')
      },
      merge: joinSets,
      empty: () => new Set(),
      clock,
      onError: e => errors.push(e.message),
    })
    queue.start()
    await settle()
    queue.ask(new Set(['a']))
    await clock.advance(DELAY)
    assert.deepEqual(errors, ['boom'])
    assert.equal(calls, 2)
  })

  test('a batch is taken as its run starts, so a change heard during the run goes to the next one', async () => {
    const clock = manualClock()
    const runs = heldRuns()
    const queue = queueFor(runs, clock)
    queue.ask(new Set(['a']))
    await clock.advance(DELAY)
    queue.ask(new Set(['b']))
    await runs.finish()
    await clock.advance(DELAY)
    assert.deepEqual(runs.batches.map(b => [...b]), [['a'], ['b']])
  })
})
