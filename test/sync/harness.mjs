// Simulated browsers for the sync scenario tests: one fake sync server, several
// real sync engines (src/common/syncCore.ts) each over its own fake storage, and
// a scripted stand-in for an outdated build. Not a test file itself.

import assert from 'node:assert/strict'

import { createBackupStore } from '../../src/common/backupStore.ts'
import { OPTION_DEFAULTS } from '../../src/common/optionDefaults.ts'
import { createSavedListsReconciler } from '../../src/common/savedLists.ts'
import { canonicalStringify, decode, encode, hash, MANIFEST_KEY, pruneToSynced, SYNC_SCHEMA_VERSION } from '../../src/common/syncCodec.ts'
import { ALARM_CONSISTENCY, ALARM_PUSH, createSyncEngine } from '../../src/common/syncCore.ts'
import { SYNC_META_DEFAULTS } from '../../src/common/syncMetaDefaults.ts'
import { createDefaultMarks, localMarkIds, markItems, packIds } from '../../src/common/workMarks.ts'

const clone = v => (v === undefined ? undefined : structuredClone(v))
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b)
/**
 * Let every promise chain and I/O callback already queued run. Not a timer:
 * nothing here waits on a clock, and Windows fires a zero-delay timer only
 * every 15 ms, which once made these scenarios take minutes.
 */
const tick = () => new Promise(resolve => setImmediate(resolve))

/**
 * The sync server. Each browser keeps its own view of the synced items and an
 * outbox of the writes it hasn't sent yet; `deliver()` sends every connected
 * browser's outbox in turn (a later write to the same item wins, which is how
 * Chrome resolves them) and then brings every connected view up to date, firing
 * `storage.onChanged` wherever an item changed.
 */
export function createCloud() {
  const server = new Map()
  const peers = []
  const actors = []

  function attach(peer) {
    peers.push(peer)
    for (const [key, value] of server)
      peer.view.set(key, clone(value))
  }

  function deliver() {
    let moved = false
    for (const peer of peers) {
      if (!peer.online)
        continue
      for (const [key, value] of peer.outbox.splice(0)) {
        moved = true
        if (value === undefined)
          server.delete(key)
        else
          server.set(key, clone(value))
      }
    }
    for (const peer of peers) {
      if (!peer.online)
        continue
      const changes = {}
      for (const [key, value] of server) {
        if (!same(peer.view.get(key), value)) {
          peer.view.set(key, clone(value))
          changes[key] = { newValue: clone(value) }
        }
      }
      for (const key of [...peer.view.keys()]) {
        if (!server.has(key)) {
          peer.view.delete(key)
          changes[key] = {}
        }
      }
      if (Object.keys(changes).length)
        peer.notify(changes)
    }
    return moved
  }

  /**
   * Let everything play out: deliver writes, let each browser react, fire the
   * alarms that reaction set (standing in for the minute passing), and repeat
   * until nothing moves. Bounded, so an echo loop fails the scenario instead
   * of hanging it.
   *
   * Once nothing moves, the browsers have converged: each one that is syncing
   * with nothing in its way agrees with the upload the server holds
   * (`assertInStep`). That is asserted where every browser is on a build that
   * merges uploads made beside its own; beside one that isn't, two uploads
   * that cross can still leave each browser on its own. `unplaced` is for a
   * scenario that ends on an upload no browser can merge.
   */
  async function run({ rounds = 25, unplaced = false } = {}) {
    for (let round = 1; round <= rounds; round++) {
      let busy = deliver()
      for (const actor of actors)
        await actor.settle()
      for (const actor of actors)
        busy = (await actor.react()) || busy
      busy ||= peers.some(peer => peer.online && peer.outbox.length > 0)
      if (!busy) {
        if (actors.every(actor => actor.merges))
          actors.forEach(actor => actor.assertInStep(server.get(MANIFEST_KEY), { unplaced }))
        return round
      }
    }
    assert.fail(`the browsers were still answering each other after ${rounds} rounds`)
  }

  return {
    server,
    manifest: () => clone(server.get(MANIFEST_KEY)) ?? null,
    attach,
    deliver,
    run,
    addActor: actor => actors.push(actor),
  }
}

/**
 * One browser running the real engine. `options` and `meta` seed its storage;
 * `version` is the sync version its build speaks. `stored` is its stored lists
 * (`cache.searchLists`).
 *
 * `savedLists` says whether its build keeps saved-list records. One that does
 * runs the background's half of them, the saved-list planner, one run at a time:
 * once as it is installed (the migration), whenever its tracked lists or stored
 * lists change, and inside the engine before a pull is applied.
 *
 * Its backups are the background's own store, over a `storage.local` of its
 * own, on a clock that stays within one day. `failBackups` makes every backup
 * it has to write fail, as a full or broken `storage.local` would: a daily one
 * too, whenever daily backups are on, since a failed one never counts as the
 * day's. `breakBackups()` does the same from then on.
 *
 * `ids: false` is a build from before the synced copy carried an ID, which
 * speaks sync version 11 at most (`version`): it never sees a copy's ID, or
 * the line an upload carries, on a copy, writes neither, and keeps neither
 * with its agreement. `restart({ version, ids: true })` updates it.
 *
 * `bases: false` is a build that keeps no copy of the settings it agreed on,
 * and so replaces its unsent edits with whatever it pulls.
 * `restart({ bases: true })` updates it.
 *
 * `forks: false` is a build that keeps no copies to merge against and doesn't
 * count the uploads a copy holds: its uploads say nothing of either, and it
 * sees nothing of them on a copy. `restart({ forks: true })` updates it. A
 * build that keeps no settings as agreed on (`bases: false`) keeps none
 * either.
 *
 * The engine and the backups read one clock, which stands still until
 * `advance` moves it; each backup is taken a millisecond after the last. The push's and the read retry's alarms fire at the next
 * round, as if their minute had passed; the consistency check's fires once
 * the clock reaches it.
 */
export function createDevice(cloud, name, { options = {}, meta = {}, version, online = true, savedLists = true, stored = {}, failBackups = false, ids = true, bases = true, forks = true } = {}) {
  let opts = clone({ ...OPTION_DEFAULTS, ...options })
  let searchLists = clone(stored)
  const state = { ...clone(SYNC_META_DEFAULTS), ...clone(meta) }
  let alarms = new Map()
  const local = new Map()
  let backupsFail = failBackups
  /** Run once, as the next backup is written. */
  let onBackup = null
  let clock = new Date(2026, 9, 9, 12).getTime()
  /** Each backup a millisecond apart, without moving the clock the engine reads. */
  let backupTick = 0
  let seq = 0
  let engine
  let keepsSavedLists = savedLists
  let knowsIds = ids
  let keepsBases = bases
  let keepsForks = forks && bases
  /**
   * The base isn't one the engine wrote with the agreement it holds: a test
   * wrote it (`setMeta`), or a build that keeps none moved the agreement on
   * and left it behind. It is then no part of what the engine answers for,
   * until the engine writes one.
   */
  let strayBase = false
  /** The copies kept to merge against are ones a test wrote (`setMeta`), until the engine writes them. */
  let strayFork = false
  /** Run once, just after the next upload is written. */
  let onUpload = null
  let planner = Promise.resolve()

  /** `value` as a build that knows no copy's ID has it: a manifest, or an agreement, without one or a line. */
  const withoutIds = value => (knowsIds || !value || typeof value !== 'object' ? value : (({ i, p, o, ...rest }) => rest)(value))
  /** A manifest as this build reads and writes it: one that doesn't count uploads never sees or writes a count. */
  const asItKnows = value => (keepsForks || !value || typeof value !== 'object' ? withoutIds(value) : (({ f, c, e, ...rest }) => withoutIds(rest))(value))

  const peer = {
    name,
    view: new Map(),
    outbox: [],
    online,
    notify: changes => engine.onStorageChanged(changes, 'sync'),
  }

  const sync = {
    async get(keys) {
      const wanted = keys == null ? [...peer.view.keys()] : Array.isArray(keys) ? keys : [keys]
      const out = {}
      for (const key of wanted) {
        if (peer.view.has(key))
          out[key] = clone(key === MANIFEST_KEY ? asItKnows(peer.view.get(key)) : peer.view.get(key))
      }
      return out
    },
    async set(written) {
      const items = MANIFEST_KEY in written ? { ...written, [MANIFEST_KEY]: asItKnows(written[MANIFEST_KEY]) } : written
      const changes = {}
      for (const [key, value] of Object.entries(items)) {
        peer.view.set(key, clone(value))
        peer.outbox.push([key, clone(value)])
        changes[key] = { newValue: clone(value) }
      }
      const during = onUpload
      onUpload = null
      during?.()
      // storage.sync fires onChanged on the writing browser too.
      queueMicrotask(() => engine.onStorageChanged(changes, 'sync'))
    },
    async remove(keys) {
      const changes = {}
      for (const key of Array.isArray(keys) ? keys : [keys]) {
        peer.view.delete(key)
        peer.outbox.push([key, undefined])
        changes[key] = {}
      }
      queueMicrotask(() => engine.onStorageChanged(changes, 'sync'))
    },
    async getBytesInUse() {
      return JSON.stringify([...peer.view]).length
    },
  }

  const deps = {
    defaults: OPTION_DEFAULTS,
    version,
    now: () => clock,
    readOptions: async () => clone(opts),
    async writeOptions(update) {
      opts = { ...opts, ...clone(update) }
      const changes = Object.fromEntries(Object.keys(update).map(key => [`option.${key}`, {}]))
      queueMicrotask(() => {
        engine.onStorageChanged(changes, 'local')
        if (keepsSavedLists && 'trackedLists' in update)
          void reconcile()
      })
    },
    prePull: savedLists ? reconcile : undefined,
    meta: {
      get: async keys => Object.fromEntries(keys.map(key => [key, clone(state[key])])),
      async set(update) {
        const { base, ...rest } = update
        const { fork, seen, ...known } = keepsBases ? update : rest
        const kept = keepsForks ? { ...known, ...('fork' in update ? { fork } : {}), ...('seen' in update ? { seen } : {}) } : known
        if ('fork' in kept)
          strayFork = false
        if ('base' in kept)
          strayBase = false
        else if ('meta' in kept && state.base !== null)
          strayBase = true
        Object.assign(state, clone('meta' in kept ? { ...kept, meta: withoutIds(kept.meta) } : kept))
      },
    },
    sync,
    alarms: {
      create: (alarm, info) => { alarms.set(alarm, { ...info, due: clock + info.delayInMinutes * 60_000 }) },
      get: async alarm => alarms.get(alarm),
      clear: async alarm => alarms.delete(alarm),
    },
    randomId: () => `${name}-${++seq}`,
  }

  deps.backups = createBackupStore({
    local: {
      async get(keys) {
        const wanted = keys ?? [...local.keys()]
        return Object.fromEntries(wanted.filter(key => local.has(key)).map(key => [key, clone(local.get(key))]))
      },
      async set(items) {
        const during = onBackup
        onBackup = null
        during?.()
        if (backupsFail)
          throw new Error(`${name}: storage.local could not be written`)
        for (const [key, value] of Object.entries(items))
          local.set(key, clone(value))
      },
      async remove(keys) {
        for (const key of keys)
          local.delete(key)
      },
      getKeys: async () => [...local.keys()],
    },
    meta: deps.meta,
    readOptions: deps.readOptions,
    writeOptions: deps.writeOptions,
    now: () => clock + backupTick++,
  })

  /** The background's reconciler, over this browser's storage. */
  const reconciler = createSavedListsReconciler({
    read: async () => clone({ trackedLists: opts.trackedLists, savedLists: opts.savedLists, searchLists }),
    write: update => deps.writeOptions(update),
  })

  /** The planner's run, after any already under way; `settle` waits for the last one asked for. */
  function reconcile() {
    const run = reconciler()
    planner = run.catch(() => {})
    return run
  }

  /**
   * What holds of its sync state whenever it is at rest. The settings it keeps
   * as agreed on are the ones its agreement's hash is of. And while it syncs
   * with nothing in the way, settings that differ from the agreed ones are
   * marked unsent, and settings marked unsent have their upload due.
   */
  function assertAtRest() {
    const { base, fork, seen, meta: agreed, enabled, dirty, pause, staleBuild, inconsistent } = state
    if (fork !== null && !strayFork && seen !== null && fork.at === agreed.w && seen.at === agreed.w) {
      for (const copy of fork.copies)
        assert.ok(Object.entries(copy.c).every(([device, g]) => (seen.c[device] ?? 0) >= g), `${name} keeps a copy to merge against that holds an upload its settings don't`)
    }
    if (base !== null && !strayBase)
      assert.equal(hash(canonicalStringify(base.settings)), agreed.h, `${name} keeps a base that isn't the settings it agreed on`)
    if (enabled && !pause && !staleBuild && agreed.g > 0 && hash(canonicalStringify(pruneToSynced(opts, OPTION_DEFAULTS))) !== agreed.h)
      assert.equal(dirty, true, `${name} holds settings it hasn't sent and isn't marked as holding them`)
    if (enabled && !pause && !staleBuild && !inconsistent && dirty && !state.lastError)
      assert.equal(alarms.has(ALARM_PUSH), true, `${name} holds settings it hasn't sent with no upload due`)
  }

  engine = createSyncEngine(deps)
  cloud.attach(peer)
  if (keepsSavedLists)
    void reconcile()

  /** Its backups in storage, oldest first. */
  const storedBackups = () => [...local.values()].sort((a, b) => a.createdAt - b.createdAt)

  const device = {
    name,
    peer,
    /** Whether its build merges an upload made beside its own. */
    get merges() { return knowsIds && keepsBases && keepsForks },
    /**
     * Syncing with nothing in its way, it agrees with `copy`, the upload the
     * server holds, where the two can be compared: `copy` counts the uploads
     * it holds, from the upload this browser counts from, under the ID and on
     * the line this browser agrees with. A copy another browser started, or
     * one a *Keep* stands between it and, is the reader's to choose over, and
     * one from a build that doesn't count is weighed by its generation.
     * `unplaced` allows the one way left to be apart: an upload no browser
     * kept the settings to merge, older than the one agreed with, which waits
     * for the next upload from any browser.
     */
    assertInStep(copy, { unplaced = false } = {}) {
      const { meta: agreed, seen, enabled, pause, staleBuild, inconsistent } = state
      if (!copy?.c || !peer.online || !enabled || pause || staleBuild || inconsistent || copy.v !== (deps.version ?? SYNC_SCHEMA_VERSION))
        return
      if (agreed.g === 0 || (agreed.i && copy.i && agreed.i !== copy.i) || !same(agreed.p, copy.p))
        return
      const from = seen?.at === agreed.w ? seen.e : { g: agreed.g, w: agreed.w }
      if (!same(from, copy.e))
        return
      if (unplaced && (copy.g < agreed.g || (copy.g === agreed.g && copy.w < agreed.w)))
        return
      assert.equal(agreed.w, copy.w, `${name} is at rest on an upload that isn't the one the server holds`)
    },
    /** Its event backups, oldest first: each one's kind and the settings it holds. */
    get backups() {
      return storedBackups().filter(backup => backup.kind !== 'daily').map(backup => ({ kind: backup.kind, options: clone(backup.options) }))
    },
    /** Its daily backups, oldest first, as `backups` has the others. */
    get dailyBackups() {
      return storedBackups().filter(backup => backup.kind === 'daily').map(backup => ({ kind: backup.kind, options: clone(backup.options) }))
    },
    get options() { return clone(opts) },
    get meta() { return clone(state) },
    get alarms() { return [...alarms.keys()] },
    get engine() { return engine },
    /** Its stored lists, `cache.searchLists`. */
    get stored() { return clone(searchLists) },
    /** The synced items as it sees them: the copy it last wrote or was sent. */
    get synced() { return Object.fromEntries([...peer.view].map(([key, value]) => [key, clone(value)])) },

    /**
     * The sync service hands it `items` as the synced store, as a service can
     * before it settles on the write that lands last: its view becomes them,
     * and it hears of each item that changed.
     */
    async receive(items) {
      const changes = {}
      for (const key of new Set([...peer.view.keys(), ...Object.keys(items)])) {
        if (same(peer.view.get(key), items[key]))
          continue
        if (key in items)
          peer.view.set(key, clone(items[key]))
        else
          peer.view.delete(key)
        changes[key] = key in items ? { newValue: clone(items[key]) } : {}
      }
      if (Object.keys(changes).length)
        engine.onStorageChanged(changes, 'sync')
      await device.settle()
    },

    /** Wait for every queued storage event, engine operation and planner run to finish. */
    async settle() {
      for (let pass = 0; pass < 6; pass++) {
        await tick()
        await engine.idle()
        await planner
      }
      assertAtRest()
    },

    /** A search view stores a list, as `cache.searchLists[key]`. */
    async store(key, list) {
      searchLists = { ...searchLists, [key]: clone(list) }
      if (keepsSavedLists)
        void reconcile()
      await device.settle()
    },

    /** Fire the alarms that are due: the push's and the read retry's as if their delay had passed, the consistency check's once the clock has reached it. */
    async react() {
      const due = [...alarms].filter(([name, info]) => name !== ALARM_CONSISTENCY || info.due <= clock).map(([name]) => name)
      if (!peer.online || !due.length)
        return false
      for (const alarm of due)
        alarms.delete(alarm)
      for (const alarm of due)
        engine.onAlarm({ name: alarm })
      await device.settle()
      return true
    },

    /**
     * Its pending push runs while it is offline, as a browser cut off from the
     * sync service still writes to its synced storage: the upload waits in its
     * outbox until it is back. Whether a push was pending.
     */
    async pushOffline() {
      if (!alarms.delete(ALARM_PUSH))
        return false
      engine.onAlarm({ name: ALARM_PUSH })
      await device.settle()
      return true
    },

    /** Move its clock on by `ms`. */
    advance(ms) {
      clock += ms
    },

    async enableSync() {
      const result = await engine.setEnabled(true)
      await device.settle()
      return result
    },

    async disableSync() {
      const result = await engine.setEnabled(false)
      await device.settle()
      return result
    },

    /** Write device-local sync state directly, as the background does outside the engine. */
    async setMeta(update) {
      Object.assign(state, clone(update))
      if ('base' in update)
        strayBase = true
      if ('fork' in update)
        strayFork = true
    },

    /** From now on, every backup it has to write fails, as `failBackups` has them fail from the start. */
    breakBackups() {
      backupsFail = true
    },

    /**
     * Runs `fn` just after its next upload is written, before the engine reads
     * it back: another browser's upload reaching it in between, say.
     */
    whileUploading(fn) {
      onUpload = fn
    },

    /** Runs `fn` as its next backup is written: something that happens while the engine is partway through what took it. */
    whileBackingUp(fn) {
      onBackup = fn
    },

    /** The reader answers a held update, or which settings to keep as sync turns on: whether it was answered. */
    async resolveHeld(choice) {
      return (await device.answer(choice)).resolved
    },

    /** As `resolveHeld`, with the whole answer: `refused` says why an answer wasn't taken. */
    async answer(choice) {
      const answer = await engine.resolveHeld(choice)
      await device.settle()
      return answer
    },

    /** The reader replaces synced settings that can't be read whole with this browser's: whether they were sent. */
    async replace() {
      const replaced = await engine.replaceSyncedCopy()
      await device.settle()
      return replaced
    },

    /** A change the reader makes in this browser's options. */
    async edit(update) {
      await deps.writeOptions(update)
      await device.settle()
    },

    /**
     * The worker restarts (an extension reload, an update, the browser coming
     * back): alarms are gone, the engine's memory is gone, storage survives.
     * `start` is whatever the background does at the top level when it wakes.
     *
     * An update can bring saved lists (`savedLists`), and with them `migrate`,
     * the migration's planner run, ahead of the engine's reconciliation with the
     * cloud, as an install runs them. Without `migrate`, the engine gets there
     * first. It can bring the synced copy's ID (`ids`), finding its agreement
     * with none, and the keeping of the settings agreed on (`bases`), finding
     * none kept, and the copies kept to merge against (`forks`), finding none
     * either.
     */
    async restart({ version: nextVersion, init = false, savedLists: keeps, migrate = false, ids: nextIds, bases: nextBases, forks: nextForks } = {}) {
      alarms = new Map()
      if (nextVersion !== undefined)
        deps.version = nextVersion
      if (nextIds !== undefined)
        knowsIds = nextIds
      if (nextBases !== undefined)
        keepsBases = nextBases
      if (nextForks !== undefined)
        keepsForks = nextForks
      keepsForks &&= keepsBases
      if (keeps !== undefined) {
        keepsSavedLists = keeps
        deps.prePull = keeps ? reconcile : undefined
      }
      engine = createSyncEngine(deps)
      await engine.start?.()
      if (migrate)
        await reconcile()
      // An update or browser start also reconciles with the cloud.
      if (init)
        await engine.init()
      await device.settle()
    },
  }

  cloud.addActor(device)
  return device
}

/**
 * An outdated build that keeps syncing: whenever the cloud changes under it, it
 * copies the payload into its own storage and pushes back a copy holding only
 * the options it knows (`knownKeys`), with no key list, on sync version 1. That
 * is what the first sync build did. Like that build, it goes quiet the moment
 * the cloud carries a newer sync version.
 */
export function createLegacyDevice(cloud, name, { knownKeys, options = {}, legacyOptions = {} }) {
  const legacyDefaults = Object.fromEntries(knownKeys.map(key => [key, OPTION_DEFAULTS[key]]))
  Object.assign(legacyDefaults, Object.fromEntries(Object.keys(legacyOptions).map(key => [key, emptyLike(legacyOptions[key])])))
  let opts = { ...clone(legacyDefaults), ...clone(options), ...clone(legacyOptions) }
  let seq = 0
  let pending = false
  let pushes = 0

  const peer = {
    name,
    view: new Map(),
    outbox: [],
    online: true,
    notify: () => {
      pending = true
    },
  }
  cloud.attach(peer)

  async function write(generation) {
    const { chunks, manifest } = await encode(opts, legacyDefaults, generation, `${name}.${++seq}`)
    manifest.v = 1
    delete manifest.k
    for (const [key, value] of Object.entries({ ...chunks, [MANIFEST_KEY]: manifest })) {
      peer.view.set(key, clone(value))
      peer.outbox.push([key, clone(value)])
    }
    pushes++
  }

  const legacy = {
    peer,
    /** How many copies it has written. */
    get pushes() { return pushes },
    async settle() {},
    async react() {
      if (!pending || !peer.online)
        return false
      pending = false
      const remote = peer.view.get(MANIFEST_KEY)
      if (!remote || remote.v > 1 || remote.w.startsWith(`${name}.`))
        return false
      const result = await decode(Object.fromEntries(peer.view), 1)
      if (!result.ok)
        return false
      opts = { ...opts, ...clone(result.options) }
      await write(remote.g + 1)
      return true
    },
    /**
     * Write regardless of what the cloud holds: an old build that was offline
     * when the newer version landed, and never saw it before writing.
     */
    async overwrite() {
      await write((peer.view.get(MANIFEST_KEY)?.g ?? 0) + 1)
    },
  }
  cloud.addActor(legacy)
  return legacy
}

function emptyLike(value) {
  if (Array.isArray(value))
    return []
  if (value && typeof value === 'object')
    return Object.fromEntries(Object.entries(value).map(([key, inner]) => [key, typeof inner === 'boolean' ? false : emptyLike(inner)]))
  return value
}

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

export function rulesFixture(count) {
  return {
    enabled: true,
    colors: {},
    filters: Array.from({ length: count }, (_, i) => ({ target: 'freeform', value: `Tag ${i}`, matcher: 'exact', behavior: 'hide' })),
  }
}

export function marksFixture(ids, { read = ids } = {}) {
  const marks = createDefaultMarks()
  marks.read.items = packIds(read)
  return { enabled: true, marks, version: 1 }
}

export function textReplacementsFixture(count) {
  return {
    enabled: true,
    tools: true,
    rules: Array.from({ length: count }, (_, i) => ({ find: `find ${i}`, replace: `replace ${i}`, caseSensitive: false, matchCasing: false, wholeWord: true })),
  }
}

/**
 * `count` tracked lists, each a works search for a different word — different
 * queries, so each one is its own entry as far as the guard is concerned.
 */
export function trackedListsFixture(count, over = {}) {
  return {
    enabled: true,
    target: 40,
    reviewedThrough: 0,
    lists: Array.from({ length: count }, (_, i) => ({
      id: `l${i}`,
      kind: 'text-search',
      url: `/works/search?work_search%5Bquery%5D=word+${i}`,
      alias: `Search ${i}`,
      tracked: true,
      since: 20000,
    })),
    ...over,
  }
}

/** Every work id carrying any mark. */
export function markedWorks(options) {
  const ids = new Set()
  for (const mark of localMarkIds(options.workMarks.marks)) {
    for (const id of markItems(options.workMarks.marks, mark))
      ids.add(id)
  }
  return ids
}

export const range = (from, count) => Array.from({ length: count }, (_, i) => String(from + i))
