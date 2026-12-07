// Random interleavings of edits, uploads and deliveries between browsers
// running the real engine over one simulated sync server (see ./harness.mjs),
// each replayed from a seed. scenario.test.mjs holds the crossings someone
// thought of; these are the ones nobody did.

import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { isDeepStrictEqual } from 'node:util'

import { OPTION_DEFAULTS } from '../../src/common/optionDefaults.ts'
import { decode, pruneToSynced } from '../../src/common/syncCodec.ts'
import { createCloud, createDevice, marksFixture, range, rulesFixture } from './harness.mjs'

const NAMES = ['laptop', 'desktop', 'tablet', 'phone']
const STEPS = 14
/** The settings the browser that starts the synced copy holds. */
const STARTING = { rules: rulesFixture(40), workMarks: marksFixture(range(1000, 20)) }

const rule = value => ({ target: 'freeform', value, matcher: 'exact', behavior: 'hide' })
const ruleValues = options => options.rules.filters.map(filter => filter.value)
const synced = browser => pruneToSynced(browser.options, OPTION_DEFAULTS)

/** Numbers in [0, 1), the same ones for the same seed (mulberry32). */
function seeded(seed) {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6D2B79F5) >>> 0
    let mixed = state
    mixed = Math.imul(mixed ^ (mixed >>> 15), mixed | 1)
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61)
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296
  }
}

/**
 * One run: the order the browsers turn sync on in, the first starting the
 * copy, and what happens then. A browser adds a rule, removes one or changes
 * its reading speed; makes the upload it has due, online or cut off; goes
 * offline or comes back; is `shown` the synced store as the service held it
 * at some earlier point, as a service can before it settles; or the service
 * delivers what it holds, once (`deliver`) or until every browser is at rest
 * (`rest`).
 */
function plan(seed, names) {
  const next = seeded(seed)
  const pick = list => list[Math.floor(next() * list.length)]
  const order = [...names]
  for (let i = order.length - 1; i > 0; i--) {
    const j = Math.floor(next() * (i + 1));
    [order[i], order[j]] = [order[j], order[i]]
  }
  const steps = []
  let removals = 0
  for (let i = 0; i < STEPS; i++) {
    const roll = next()
    const who = pick(names)
    if (roll < 0.30)
      steps.push({ does: 'add', who })
    else if (roll < 0.38 && removals++ < 4)
      steps.push({ does: 'remove', who, at: next() })
    else if (roll < 0.46)
      steps.push({ does: 'speed', who })
    else if (roll < 0.62)
      steps.push({ does: 'upload', who })
    else if (roll < 0.72)
      steps.push({ does: 'deliver' })
    else if (roll < 0.80)
      steps.push({ does: 'offline', who })
    else if (roll < 0.88)
      steps.push({ does: 'online', who })
    else if (roll < 0.93)
      steps.push({ does: 'shown', who, at: next() })
    else
      steps.push({ does: 'rest' })
  }
  return { order, steps }
}

const told = ({ order, steps }) => `joined in the order ${order.join(', ')}; ${steps.map(step => (step.who ? `${step.who} ${step.does}` : step.does)).join(', ')}`

/**
 * Plays a run out, then brings every browser online and lets them come to
 * rest. Answers what the browsers hold then, every rule the run added and
 * every one it removed.
 */
async function play({ order, steps }) {
  const cloud = createCloud()
  const browsers = {}
  for (const name of order) {
    const browser = createDevice(cloud, name, Object.keys(browsers).length ? {} : { options: STARTING })
    await browser.settle()
    await browser.enableSync()
    await cloud.run()
    browsers[name] = browser
  }
  const all = Object.values(browsers)
  const added = new Set()
  const removed = new Set()
  const served = []
  const serve = () => served.push(Object.fromEntries([...cloud.server].map(([key, value]) => [key, structuredClone(value)])))
  serve()
  let edits = 0

  for (const step of steps) {
    const browser = browsers[step.who]
    switch (step.does) {
      case 'add': {
        const value = `From the ${step.who} ${++edits}`
        added.add(value)
        await browser.edit({ rules: { ...browser.options.rules, filters: [...browser.options.rules.filters, rule(value)] } })
        break
      }
      case 'remove': {
        const held = ruleValues(browser.options)
        if (!held.length)
          break
        const value = held[Math.floor(step.at * held.length)]
        removed.add(value)
        await browser.edit({ rules: { ...browser.options.rules, filters: browser.options.rules.filters.filter(filter => filter.value !== value) } })
        break
      }
      case 'speed':
        await browser.edit({ wordsPerMinute: 300 + ++edits })
        break
      case 'upload':
        if (browser.peer.online)
          await browser.react()
        else
          await browser.pushOffline()
        break
      case 'offline':
        browser.peer.online = false
        break
      case 'online':
        browser.peer.online = true
        break
      case 'shown':
        if (browser.peer.online)
          await browser.receive(served[Math.floor(step.at * served.length)])
        break
      case 'deliver':
        cloud.deliver()
        for (const each of all)
          await each.settle()
        serve()
        break
      case 'rest':
        await cloud.run({ rounds: 40 })
        serve()
        break
    }
  }
  for (const browser of all)
    browser.peer.online = true
  await cloud.run({ rounds: 40 })
  return { cloud, all, added, removed }
}

/** Every browser holds the synced copy, which can be read whole, with nothing unsent and nothing asked. */
async function assertAgreed({ cloud, all }, run) {
  const copy = await decode(Object.fromEntries(cloud.server))
  assert.equal(copy.ok, true, `the synced copy can't be read whole (${run})`)
  for (const browser of all) {
    assert.equal(browser.meta.pause, null, `the ${browser.name} asks something (${run})`)
    assert.equal(browser.meta.dirty, false, `the ${browser.name} holds settings it hasn't sent (${run})`)
    assert.ok(isDeepStrictEqual(synced(browser), copy.options), `the ${browser.name} doesn't hold the synced copy (${run})`)
  }
}

describe('random runs of edits, uploads and deliveries', () => {
  for (const [count, runs] of [[2, 60], [3, 120]]) {
    test(`between ${count} browsers: all end on one copy, which holds every rule added and none removed`, async () => {
      for (let seed = 1; seed <= runs; seed++) {
        const planned = plan(seed, NAMES.slice(0, count))
        const run = `seed ${seed}: ${told(planned)}`
        const ended = await play(planned)
        await assertAgreed(ended, run)
        const held = new Set(ruleValues(ended.all[0].options))
        assert.deepEqual([...ended.added].filter(value => !ended.removed.has(value) && !held.has(value)), [], `rules added are gone (${run})`)
        assert.deepEqual([...ended.removed].filter(value => held.has(value)), [], `rules removed are back (${run})`)
      }
    })
  }

  // Four browsers can cross so that none kept settings to merge two uploads
  // against, and the newer then replaces the other, edits and all.
  test('between 4 browsers: all end on one copy', async () => {
    for (let seed = 1; seed <= 30; seed++) {
      const planned = plan(seed, NAMES)
      await assertAgreed(await play(planned), `seed ${seed}: ${told(planned)}`)
    }
  })
})
