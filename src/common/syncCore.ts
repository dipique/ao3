import { isDeepEqual } from '@antfu/utils'

import type { BackupKind, HeldAnswer, SetSyncResult } from './api.ts'
import type { Options } from './options.ts'
import type { Manifest, UsagePart } from './syncCodec.ts'
import type { CopyFound, Inconsistency } from './syncConsistency.ts'
import type { Lineage, Question, Seen } from './syncDecide.ts'
import type { AgreedSettings, ForkCopy, ForkPoint, SeenRecord, SyncMeta, SyncPause } from './syncMeta.ts'

import { buildLocalUpdate, canonicalStringify, decode, diffChunks, diffOptions, encode, hash, lineOf, MANIFEST_KEY, pruneToSynced, QUOTA_BYTES, splitUsage, SYNC_SCHEMA_VERSION, syncedKeys } from './syncCodec.ts'
import { answerRefusal, checkCopy, foundOf, nextInconsistency, ownCopyReplaces, recheckIn } from './syncConsistency.ts'
import { countAlike, decideFirstPull, decidePull, decidePush, deviceOf, heldByBoth, holdsAll, joinSeen, questionGone, refuseUnbacked, sameUpload, seenFrom, seenOf, settingsHolding, uploadId, uploadLine, uploadSeen, weighCopy, writerToken } from './syncDecide.ts'
import { assessPull } from './syncGuard.ts'
import { mergeSynced } from './syncMerge.ts'

/**
 * Replication engine: keeps the canonical `option.*` working copy in
 * `storage.local` in sync with a compressed, chunked mirror in `storage.sync`.
 * All conflict logic is in the pure `syncDecide` functions; this is the I/O
 * around them, and it runs only in the background context (the single writer).
 *
 * **Everything it touches arrives as a dependency.** The background wires in the
 * real `browser.storage` areas, alarms and backups
 * ({@link file://./../background/syncEngine.ts}); the sync tests wire in fakes —
 * several engines, one per simulated browser, over one simulated sync server.
 * A sync bug is an interleaving across devices, and that's the only place one
 * can be replayed. So this module imports nothing that reaches for `browser`.
 */

export const ALARM_PUSH = 'ao3e-sync-push'
export const ALARM_PULL_RETRY = 'ao3e-sync-pull-retry'
/** Reads the synced copy again once a copy that can't be read whole has been waited on. */
export const ALARM_CONSISTENCY = 'ao3e-sync-consistency'
/** Generous debounce so we stay far under sync write-rate limits (≤1 push/min). */
const DEBOUNCE_MIN = 1
/** Hard ceiling: a continuous edit stream still flushes within this window. */
const MAX_WAIT_MS = 5 * 60_000
const PULL_RETRY_MIN = 0.25
const MAX_PULL_RETRIES = 3
/** How many copies a browser keeps the settings of, to merge against. */
const FORKS_KEPT = 8

const isChunkKey = (k: string) => /^o\d+$/.test(k)

/** A read of the synced store that found a whole copy, or none at this sync version. */
const WHOLE: CopyFound = { read: 'whole' }
const NONE: CopyFound = { read: 'none' }

/** The subset of a `storage.sync` area the engine uses. */
export interface SyncStorageArea {
  get: (keys: string | string[] | null) => Promise<Record<string, unknown>>
  set: (items: Record<string, unknown>) => Promise<void>
  remove: (keys: string | string[]) => Promise<void>
  getBytesInUse?: (keys: null) => Promise<number>
}

/** The subset of `browser.alarms` the engine uses. */
export interface SyncAlarms {
  create: (name: string, info: { delayInMinutes: number }) => unknown
  get: (name: string) => Promise<unknown>
  clear: (name: string) => Promise<unknown>
}

export interface SyncLogger {
  log: (...args: unknown[]) => void
  warn: (...args: unknown[]) => void
  error: (...args: unknown[]) => void
}

export interface SyncDeps {
  /** Every option's default (what pruning compares against). */
  defaults: Options
  readOptions: () => Promise<Options>
  writeOptions: (update: Partial<Options>) => Promise<void>
  meta: {
    get: <K extends keyof SyncMeta>(keys: K[]) => Promise<Pick<SyncMeta, K>>
    set: (update: Partial<SyncMeta>) => Promise<void>
  }
  sync: SyncStorageArea
  alarms: SyncAlarms
  backups: {
    /** Snapshot the current options if today has no backup yet. */
    maybeDaily: () => Promise<void>
    /**
     * Snapshot `snapshot`, or the current options when it's absent. Resolves
     * once a backup holds them: a new one, or the newest of its kind where that
     * holds the same already. Rejects when one has to be written and isn't.
     */
    create: (kind: BackupKind, snapshot?: Partial<Options>) => Promise<void>
  }
  /**
   * Bring this browser's own options into line before a pull is weighed against
   * them and applied: the saved-list planner, which moves an entry that isn't
   * tracked out of `trackedLists` and into a record that never syncs. A pull
   * replaces `trackedLists` whole, so one that arrived before the migration had
   * moved them would take those lists, titles and all, with it.
   */
  prePull?: () => Promise<void>
  /** The sync version this build speaks. Defaults to {@link SYNC_SCHEMA_VERSION}. */
  version?: number
  now?: () => number
  randomId?: () => string
  logger?: SyncLogger
}

export interface SyncUsageReport {
  used: number
  quota: number
  overheadBytes: number
  /** How the bytes past the overhead split between the copy's parts; absent while it can't be read whole. */
  parts?: Record<UsagePart, number>
}

export interface SyncStatusReport {
  enabled: boolean
  lastError: string
  lastSyncAt: number
  generation: number
  dirty: boolean
}

const SILENT: SyncLogger = { log() {}, warn() {}, error() {} }

export function createSyncEngine(deps: SyncDeps) {
  const { defaults, meta, sync, alarms, backups } = deps
  const now = deps.now ?? Date.now
  const randomId = deps.randomId ?? (() => crypto.randomUUID().slice(0, 8))
  const logger = deps.logger ?? SILENT
  /** Read each time: the tests swap the version a simulated browser speaks when it "updates". */
  const version = () => deps.version ?? SYNC_SCHEMA_VERSION

  /** Bounded, in-memory retry counter for half-propagated reads (resets on restart — fine). */
  let pullRetries = 0

  // Serialize every mutating operation so concurrent storage/alarm events can't
  // interleave a read-modify-write. This also makes the push's own sync-write echo
  // harmless: the echoed pull queues behind the push and sees the updated meta.
  let chain: Promise<unknown> = Promise.resolve()
  function withLock<T>(fn: () => Promise<T>): Promise<T> {
    const run = chain.then(fn, fn)
    chain = run.then(() => {}, () => {})
    return run
  }

  // -------------------------------------------------------------------------
  // Public surface (wired into background.ts listeners + API)
  // -------------------------------------------------------------------------

  /** Synchronous storage.onChanged handler — must stay sync so MV3 never misses a wake event. */
  function onStorageChanged(changes: Record<string, unknown>, areaName: string): void {
    if (areaName === 'local') {
      if (Object.keys(changes).some(k => k.startsWith('option.')))
        void withLock(handleLocalChange)
    }
    else if (areaName === 'sync') {
      if (Object.keys(changes).some(k => k === MANIFEST_KEY || isChunkKey(k)))
        void withLock(() => pull())
    }
  }

  function onAlarm(alarm: { name: string }): void {
    if (alarm.name === ALARM_PUSH)
      void withLock(() => push())
    else if (alarm.name === ALARM_PULL_RETRY)
      void withLock(() => pull())
    else if (alarm.name === ALARM_CONSISTENCY)
      void withLock(recheck)
  }

  /**
   * As the wait on a copy that couldn't be read whole ends: read the store
   * itself, then pull. The pull doesn't read again a copy it has already
   * weighed, whose parts may have changed since.
   */
  async function recheck(): Promise<void> {
    await readStore()
    await pull()
  }

  /**
   * Run every time the worker starts, whatever woke it: re-arm a push that was
   * pending when the last one stopped, and the read again of a synced copy
   * that couldn't be read whole. Alarms don't reliably survive an extension
   * reload (which an import does straight after writing options), and nothing
   * else notices a browser still marked dirty, or a copy that never changes.
   */
  async function start(): Promise<void> {
    await withLock(async () => {
      const { enabled, dirty, staleBuild, inconsistent } = await meta.get(['enabled', 'dirty', 'staleBuild', 'inconsistent'])
      if (!enabled || staleBuild)
        return
      if (dirty && !(await alarms.get(ALARM_PUSH)))
        await scheduleAlarm()
      if (!(await alarms.get(ALARM_CONSISTENCY)))
        await armRecheck(inconsistent)
    })
  }

  /** Startup reconciliation: adopt anything newer, resume a pending push. */
  async function init(): Promise<void> {
    if (!(await meta.get(['enabled'])).enabled)
      return
    await withLock(async () => {
      await getDeviceId()
      await pull()
      if ((await meta.get(['dirty'])).dirty)
        await scheduleAlarm()
    })
  }

  /**
   * Off at once, so nothing already queued syncs, and again in its turn, so a
   * turning-on queued ahead of it can't leave sync on. On only in its turn, so
   * nothing already queued runs on the agreement that turning on forgets.
   */
  async function setEnabled(enabled: boolean): Promise<SetSyncResult> {
    if (enabled)
      return withLock(enable)
    await meta.set({ enabled })
    return withLock(disable)
  }

  /** Explicit "forget the cloud copy" action — removes this extension's sync keys. */
  async function clearSyncedData(): Promise<void> {
    await withLock(async () => {
      const items = await sync.get(null)
      const keys = Object.keys(items).filter(k => k === MANIFEST_KEY || isChunkKey(k))
      if (keys.length)
        await sync.remove(keys)
      await meta.set({ meta: { g: 0, h: '', w: '' }, base: null, fork: null, seen: null, deviceId: randomId(), dirty: false, dirtySince: 0, lastError: '', lastSyncAt: 0 })
      await noteCopy(NONE)
    })
  }

  /**
   * The reader's answer to the question sync holds for: an update the deletion
   * guard held, or which settings to keep over a copy that differs, as sync
   * turned on or when another browser started a copy of its own. `accept`
   * applies the synced copy. This browser's settings were backed up as the
   * question was asked, if `pause.backedUp` says so, and are backed up again
   * first, under the same kind, since edits made while it asked are in no
   * backup yet. With none made, the backup it points to already holds them,
   * and no second one is written. `keep` saves the synced copy as a backup, so
   * whatever the other browser had is still restorable, and pushes this
   * browser's settings over it, under the copy's ID, in a line of their own
   * chosen over that copy's: an upload landing after it was read never saw
   * them.
   *
   * Either is refused while the synced copy can't be read whole: `keep` can't
   * back it up, and `accept` can't apply it. Nothing is backed up, sent,
   * applied or cleared. `accept` whose backups can't be written is refused
   * too, once (`unbacked`, {@link refuseUnbacked}).
   */
  async function resolveHeld(choice: 'accept' | 'keep'): Promise<HeldAnswer> {
    return withLock(async () => {
      const { pause } = await meta.get(['pause'])
      if (!isQuestion(pause))
        return { resolved: false }

      const items = await sync.get(null)
      const partly = await noteCopy(await checkCopy(items, version()))
      if (partly)
        return { resolved: false, refused: answerRefusal(partly) }

      if (choice === 'accept') {
        const refused = refuseUnbacked(pause, await backUpAnswer(questionBackupKind(pause)))
        if (refused) {
          await meta.set({ pause: refused })
          logger.warn('not taking the synced settings: this browser\'s settings couldn\'t be backed up first, which the question now says')
          return { resolved: false, refused: 'unbacked' }
        }
        await pull({ acceptLoss: true, daily: false, items })
      }
      else {
        const remote = items[MANIFEST_KEY] as Manifest | undefined
        const result = await decode(items, version())
        if (result.ok) {
          const incoming = buildLocalUpdate(result.options, defaults, await deps.readOptions(), remote!.k)
          await backups.create('sync-declined', incoming)
        }
        await meta.set({ pause: null })
        await push({ force: true, over: remote })
      }

      // Answered either way, even if the cloud couldn't be read just now: the
      // next update will be assessed afresh.
      if (isQuestion((await meta.get(['pause'])).pause))
        await meta.set({ pause: null })
      return { resolved: true }
    })
  }

  /**
   * The reader's answer to synced settings that still can't be read whole
   * past the wait: replace them with this browser's, under a new ID, so every
   * browser that agreed with them weighs this browser's settings as a copy
   * another browser started, asking where its own differ. Only while the copy
   * still can't be read whole, and this browser's own settings can replace it
   * (`ownCopyReplaces`). Answers whether they were sent.
   */
  async function replaceSyncedCopy(): Promise<boolean> {
    return withLock(async () => {
      const record = await readStore()
      if (!record?.replaceable)
        return false
      await push({ fresh: true })
      return !(await meta.get(['inconsistent'])).inconsistent
    })
  }

  async function getUsage(): Promise<SyncUsageReport> {
    let used = 0
    try {
      used = await sync.getBytesInUse?.(null) ?? 0
    }
    catch { /* getBytesInUse can throw if sync is unavailable */ }
    const items = await sync.get(null)
    const manifest = (items[MANIFEST_KEY] as Manifest | undefined) ?? null
    // "Fixed overhead of our format" = the manifest item (key + JSON value + quotes).
    const overheadBytes = manifest ? MANIFEST_KEY.length + JSON.stringify(manifest).length + 2 : 0
    const report: SyncUsageReport = { used, quota: QUOTA_BYTES, overheadBytes }
    const copy = await decode(items, version())
    if (copy.ok)
      report.parts = await splitUsage(copy.options, Math.max(0, used - overheadBytes))
    return report
  }

  async function getStatus(): Promise<SyncStatusReport> {
    const m = await meta.get(['enabled', 'lastError', 'lastSyncAt', 'meta', 'dirty'])
    return {
      enabled: m.enabled,
      lastError: m.lastError,
      lastSyncAt: m.lastSyncAt,
      generation: m.meta.g,
      dirty: m.dirty,
    }
  }

  /** Resolves once every queued operation has finished (for tests and shutdown). */
  async function idle(): Promise<void> {
    let seen: Promise<unknown>
    do {
      seen = chain
      await seen
    } while (seen !== chain)
  }

  // -------------------------------------------------------------------------
  // Core operations (always run inside withLock)
  // -------------------------------------------------------------------------

  async function handleLocalChange(): Promise<void> {
    // Backups are independent of sync — keep a daily restore point regardless.
    await backups.maybeDaily()

    const { enabled, pause, staleBuild } = await meta.get(['enabled', 'pause', 'staleBuild'])
    if (!enabled || staleBuild)
      return
    // Paused for a newer cloud copy: what's edited on this build won't be
    // pushed once it's updated either — the update pulls the newer copy first.
    if (pause?.reason === 'newer-version')
      return

    // Real dirtiness is "does the pruned local state differ from what we last
    // agreed on?". A pull records the hash of what it left behind, so its own
    // writes land here equal, as does per-device churn like theme.current — no
    // echo-suppression flag is needed.
    const localHash = await currentHash()
    const { meta: agreed, dirty } = await meta.get(['meta', 'dirty'])
    if (localHash === agreed.h)
      return

    await meta.set(dirty ? { dirty: true } : { dirty: true, dirtySince: now() })
    await scheduleAlarm()
  }

  /**
   * `force` pushes over a newer cloud copy: the reader chose this browser's
   * settings over `over`, the copy they were asked about, or that copy held
   * nothing beyond defaults. It goes under that copy's ID, and starts a line
   * of its own, chosen over that copy's, so an upload landing since is one
   * that never saw it, and the browsers on that copy's line see it.
   * `fresh` pushes over a copy that can't be read whole, under a new ID: the
   * reader chose to replace it. Once it lands, a question asked over the copy
   * it replaced is over.
   */
  async function push({ force = false, over, fresh = false }: { force?: boolean, over?: Manifest, fresh?: boolean } = {}): Promise<void> {
    const { enabled, meta: agreed, base, fork, seen, pause, staleBuild, inconsistent } = await meta.get(['enabled', 'meta', 'base', 'fork', 'seen', 'pause', 'staleBuild', 'inconsistent'])
    if (!enabled || staleBuild)
      return
    // While the reader is asked whether to take the synced settings, pushing would answer for them.
    if (isQuestion(pause) && !force && !fresh) {
      logger.log('push waits: the reader has yet to answer', pause.reason)
      return
    }

    const opts = await deps.readOptions()
    const pruned = pruneToSynced(opts, defaults)
    const localHash = hash(canonicalStringify(pruned))
    const remote = await readManifest()
    const device = await getDeviceId()
    const { kept, holds, lineage } = placed(fork, seen, base, agreed, device, remote)

    let decision = decidePush(agreed, remote, localHash, version(), lineage)
    if ((force || fresh) && (decision === 'pull' || decision === 'merge'))
      decision = 'push'
    // This browser's own upload, which can no longer be read whole, is sent again.
    if (decision === 'noop' && remote && ownUpload(remote, agreed, device) && (await checkCopy(await sync.get(null), version())).read === 'partial')
      decision = 'push'
    logger.log('push decision', decision)
    if (decision === 'blocked') {
      await pauseFor({ reason: 'newer-version', remoteVersion: remote!.v })
      return
    }
    if (decision === 'wait') {
      await pauseFor({ reason: 'older-cloud', remoteVersion: remote!.v })
      return
    }
    if (decision === 'noop') {
      if (localHash === agreed.h) {
        await meta.set({ dirty: false, dirtySince: 0 })
        await seedBase(remote)
      }
      return
    }
    if (decision === 'pull' || decision === 'merge') {
      await pull()
      return
    }

    const token = writerToken(device, randomId())
    const newGen = Math.max(agreed.g, remote?.g ?? 0, over?.g ?? 0) + 1
    const id = fresh ? newCopyId(device) : uploadId(agreed, over ?? remote, force, () => newCopyId(device), version())
    const line = uploadLine(agreed, force ? { upload: { g: newGen, w: token }, over: over ?? {} } : undefined)
    // Settings chosen over a copy, or sent in place of one that can't be read,
    // were built on no copy another browser holds: they start from themselves,
    // and count as this browser's own though they are the ones it agreed on.
    // Otherwise only an upload that carries changes of this browser's own
    // counts as its latest: a merge, or settings sent again, holds what it
    // was made from.
    const chosen = force || fresh
    const sent = uploadSeen(holds, chosen || localHash !== agreed.h ? { device, g: newGen } : undefined)
    const copies = keeping([{ c: sent.c, settings: pruned }], chosen ? [] : kept)
    const { chunks, manifest } = await encode(opts, defaults, newGen, token, version(), id, line, { ...(copies.length > 1 ? { f: copies.slice(1).map(copy => copy.c) } : {}), ...sent })

    const currentItems = await sync.get(null)
    const { toSet, toRemove } = diffChunks(pickChunks(currentItems), chunks)

    try {
      await sync.set({ ...toSet, [MANIFEST_KEY]: manifest })
      if (toRemove.length)
        await sync.remove(toRemove)
    }
    catch (e) {
      const msg = e instanceof Error ? e.message : String(e)
      logger.error('push failed', msg)
      // Don't advance meta and keep `dirty` set so a later change retries.
      await meta.set({ lastError: quotaHint(msg) })
      return
    }

    // Compare-after-write: confirm our write survived a possible same-gen race.
    const after = await readManifest()
    if (after && after.w === token) {
      // The synced copy is this browser's own now, whole.
      await meta.set({
        meta: { g: newGen, h: localHash, w: token, ...(id ? { i: id } : {}), ...line },
        base: { v: version(), settings: pruned },
        fork: { v: version(), at: token, copies },
        seen: { ...sent, at: token },
        dirty: false,
        dirtySince: 0,
        lastError: '',
        lastSyncAt: now(),
        ...(isVersionPause(pause) || (fresh && isQuestion(pause)) ? { pause: null } : {}),
      })
      if (inconsistent)
        await noteCopy(WHOLE)
      logger.log('push ok, gen', newGen)
    }
    else {
      logger.warn('push lost a race; pulling the winner')
      await pull()
    }
  }

  /**
   * `acceptLoss` applies the copy whatever the deletion guard says, or whatever
   * the first pull would ask: the reader accepted it. `firstBackup` is the
   * backup turning sync on took, for the question if the first pull asks one.
   * `daily: false` leaves out the day's backup, which the answer took already.
   * `items` is the synced store as the answer read it, so the copy it applies
   * is the one it found whole; a newer one arriving meanwhile is pulled in
   * its turn.
   */
  async function pull({ acceptLoss = false, firstBackup, daily = true, items: read }: { acceptLoss?: boolean, firstBackup?: BackupRecord, daily?: boolean, items?: Record<string, unknown> } = {}): Promise<void> {
    const { enabled, meta: agreed, base, fork, seen, pause, staleBuild, inconsistent, lastError, dirtySince } = await meta.get(['enabled', 'meta', 'base', 'fork', 'seen', 'pause', 'staleBuild', 'inconsistent', 'lastError', 'dirtySince'])
    if (!enabled || staleBuild)
      return

    const items = read ?? await sync.get(null)
    const remote = (items[MANIFEST_KEY] as Manifest | undefined) ?? null
    const device = await getDeviceId()
    const { kept, holds, lineage } = placed(fork, seen, base, agreed, device, remote)
    const decision = decidePull(agreed, remote, version(), lineage)
    // A copy at another sync version isn't read whole: an older one is never
    // taken, a newer one pauses sync. Nothing at this version is left to wait on.
    if (decision === 'blocked' || decision === 'wait' || !remote)
      await noteCopy(NONE)
    if (decision === 'blocked') {
      await pauseFor({ reason: 'newer-version', remoteVersion: remote!.v })
      return
    }
    if (decision === 'wait') {
      // Never adopt an older build's copy. A browser with agreed state of its
      // own replaces it (the push decides so); one without waits for one with.
      if (agreed.g > 0)
        await scheduleAlarm()
      else
        await pauseFor({ reason: 'older-cloud', remoteVersion: remote!.v })
      return
    }
    // A copy at this build's version: whatever paused for versions is over.
    if (isVersionPause(pause))
      await meta.set({ pause: null })
    // An upload of this browser's settings as they stand, sent in its turn, as
    // any upload is, and marked unsent, so that it is sent again if it fails.
    const owe = async (): Promise<void> => {
      await meta.set({ dirty: true, dirtySince: dirtySince || now() })
      await scheduleAlarm()
      logger.log('this browser\'s settings are to be sent again')
    }
    if (decision === 'noop') {
      // The copy another browser started gave way to this browser's own: there
      // is nothing left to answer, and what was edited meanwhile can go out.
      if (questionGone(pause, agreed, remote, device)) {
        await meta.set({ pause: null })
        logger.log('the synced copy asked about gave way to this browser\'s own')
        if ((await meta.get(['dirty'])).dirty)
          await scheduleAlarm()
      }
      // This browser's own upload, read partial: it was sent whole, so parts
      // of another upload have been written over it, or its own were lost.
      // No browser can read it, and only this one knows nobody is still
      // sending it. Still so after a few reads, it is sent again.
      else if (remote && ownUpload(remote, agreed, device) && !isQuestion(pause)) {
        if ((await checkCopy(items, version())).read !== 'partial')
          pullRetries = 0
        else if (await readAgain())
          await owe()
      }
      await seedBase(remote)
      return
    }
    // This browser's settings are to go up again: for the copy's writer to
    // merge, or over a copy they already hold or can't be merged with. Nothing
    // is owed while the reader has a question to answer; and where they have
    // just taken the synced settings, the copy is applied instead, as the
    // answer said.
    const owes = decision === 'push' && !acceptLoss
    if (owes && isQuestion(pause))
      return
    // The copy already asked about: nothing new to assess until something newer
    // arrives. Its parts can still change under it: once it has been read
    // partial it is read again, and read whole it ends the record.
    if (!acceptLoss && isQuestion(pause) && remote!.g === pause.g && remote!.w === pause.w) {
      if (inconsistent)
        await noteCopy(await checkCopy(items, version()))
      return
    }

    const result = await decode(items, version())
    await noteCopy(foundOf(result, remote!))
    if (!result.ok) {
      if (result.reason === 'version') {
        await pauseFor({ reason: 'newer-version', remoteVersion: remote!.v })
        return
      }
      if (result.reason === 'empty')
        return
      // incomplete / corrupt: usually a half-propagated chunk set — retry
      // briefly, and read it again once it has been waited on. The record
      // says so past the wait; there is no error to report before then.
      // Parts of two uploads that crossed make no whole copy, and none is
      // coming: the upload owed over them makes one.
      if (await readAgain() && owes)
        await owe()
      return
    }
    pullRetries = 0
    // Owed over a copy read whole: one still arriving is left to arrive.
    if (owes) {
      await owe()
      return
    }

    await deps.prePull?.()
    const current = await deps.readOptions()
    // `remote.k` tells us which options the writing device knew about, so a device
    // on an older build can't silently reset (and wipe) ones it has never heard of.
    const incoming = buildLocalUpdate(result.options, defaults, current, remote?.k)

    // Nothing agreed yet, as after turning sync on, or a copy another browser
    // started under an ID of its own, or one that never saw the Keep this
    // browser's line comes from: adopting it would replace settings this
    // browser has never shared, so where both hold settings of their own that
    // differ, the reader chooses. The question stands in for the deletion
    // guard, and nothing is applied or pushed until it is answered. Every
    // outcome agrees on the copy's ID.
    const weight = weighCopy(agreed, remote!, device)
    if (weight.weigh !== 'update' && !acceptLoss) {
      const first = decideFirstPull(current, result.options, defaults, remote!.k)
      if (first.kind === 'send') {
        if (isQuestion(pause))
          await meta.set({ pause: null })
        await push({ force: true, over: remote! })
        return
      }
      if (first.kind === 'ask') {
        const otherCopy = weight.weigh === 'other'
        // Asked again over a newer copy, the backup taken as it first asked still stands.
        const backup = firstBackup
          ?? (pause?.reason === 'first-sync' && !!pause.otherCopy === otherCopy
            ? { backedUp: pause.backedUp, backupFailed: pause.backupFailed }
            : await backUp(otherCopy ? 'sync-held' : 'pre-sync'))
        await meta.set({ pause: { reason: 'first-sync', g: remote!.g, w: remote!.w, at: now(), ...backup, loss: first.loss, ...(otherCopy ? { otherCopy } : {}) }, ...readErrorGone(lastError) })
        logger.warn(otherCopy
          ? 'asking which settings to keep: another browser started a synced copy that differs from this browser\'s own'
          : 'asking which settings to keep: the synced copy differs from this browser\'s own')
        return
      }
    }

    // An update to the copy agreed with, reaching a browser that holds edits
    // it hasn't sent: they are replayed over it, against the settings both
    // agreed on (see syncMerge.ts), where the update alone would replace them.
    // A browser keeping none it can use is replaced. A copy made beside this
    // browser's settings is merged with them against the settings that hold
    // just what both do, so what this browser changed since is replayed, sent
    // or not. A copy the reader was asked about and took replaces, as the
    // question said it would.
    const sent = agreedSettings(base, agreed.h)
    const taken = seenOf(remote!)
    // Kept copies are whole settings, and merge as this browser's own do: the
    // options no browser syncs are its own throughout.
    const whole = (settings: Partial<Options>): Options => buildLocalUpdate(settings, defaults, current, syncedKeys(defaults))
    const against = decision === 'merge' && !acceptLoss && weight.weigh === 'update'
      ? settingsHolding(heldByBoth(holds.c, taken.c), kept, (base, one, other) => pruneToSynced(mergeSynced({ base, local: whole(one), remote: whole(other), defaults }), defaults)) ?? null
      : null
    const merges = against !== null
    const common = acceptLoss || weight.weigh !== 'update'
      ? null
      : merges
        ? against
        : hashOf(pruneToSynced(current, defaults)) !== agreed.h ? sent : null
    const desired = common ? mergeSynced({ base: common, local: current, remote: incoming, defaults }) : incoming
    // What the two uploads come to, this browser's unsent edits left out:
    // those are the settings a merge agrees on, so that an update arriving
    // before its upload replays the unsent edits alone, over a copy that
    // holds both uploads already. A browser that kept no settings of its own
    // upload has no telling them apart, and counts them as sent.
    const joined = !merges
      ? incoming
      : sent
        ? mergeSynced({ base: against, local: whole(sent), remote: incoming, defaults })
        : desired

    // An update that would take away a large share of the rules, marked works or
    // text replacements waits for the reader — see syncGuard.ts for why no key
    // list or version can make that call. Nothing is applied and the agreement
    // doesn't move, so this browser's pushes wait too. Accepting it replaces
    // every setting here, so they're backed up as it's held.
    //
    // Whether to hold is judged on what the pull would leave here, unsent edits
    // kept. What the reader is asked about is what accepting would: the copy
    // alone, which takes those edits too.
    const held = acceptLoss ? null : assessPull(current, desired)
    if (held) {
      const loss = assessPull(current, incoming) ?? held
      const backup = await backUp('sync-held')
      await meta.set({ pause: { reason: 'held', g: remote!.g, w: remote!.w, loss, at: now(), ...backup }, ...readErrorGone(lastError) })
      logger.warn('holding back a sync update that would remove', loss)
      return
    }

    // Back up the day's first state, then apply only the keys that actually
    // change. Only past the guard: a held update changes nothing, so a daily
    // backup that can't be written mustn't keep it from being held.
    if (daily)
      await backups.maybeDaily()
    const update = diffOptions(current, desired)
    if (Object.keys(update).length)
      await deps.writeOptions(update)

    // Agree on the copy as this browser holds it, not on the payload's own
    // hash. The two differ whenever the payload carries something this build
    // can't reproduce — options it doesn't know, or ones a writer on an older
    // build left out — and a browser that took that difference for a local
    // edit would push a copy it had just adopted straight back, claiming
    // defaults for everything the copy lacked.
    //
    // It is the copy that is agreed on, not what this browser holds once the
    // pull has written: what differs then is still unsent, and goes out as the
    // next upload. That is the unsent edits kept, and an edit the reader made
    // while the pull was at work. A merge of two uploads is owed an upload
    // whatever it kept: until one holds both, a browser that holds either
    // can't place the other.
    const copy = pruneToSynced(incoming, defaults)
    const agreedOn = merges ? pruneToSynced(joined, defaults) : copy
    const holding = merges ? joinSeen(holds, taken) : taken
    // Copies kept before a *Keep*, or under another count, are of settings the
    // copy taken wasn't made from. Nor is one that holds an upload this
    // browser's settings no longer do, the copy having replaced them.
    const carried = sameUpload(agreed.p, remote!.p) && countAlike(holds, taken)
      ? kept.filter(earlier => holdsAll(holding.c, earlier.c))
      : []
    const unsent = merges || hashOf(pruneToSynced(await deps.readOptions(), defaults)) !== hashOf(agreedOn)
    await meta.set({
      // A copy taken from a generation behind this browser's own leaves its
      // generation where it was, so each upload it makes is past its last.
      meta: { g: Math.max(agreed.g, remote!.g), h: hashOf(agreedOn), w: remote!.w, ...(weight.id ? { i: weight.id } : {}), ...lineOf(remote!) },
      base: { v: version(), settings: agreedOn },
      fork: { v: version(), at: remote!.w, copies: keeping([...(merges ? [{ c: holding.c, settings: agreedOn }] : []), { c: taken.c, settings: copy }], carried) },
      seen: { ...holding, at: remote!.w },
      ...(unsent ? { dirty: true, dirtySince: dirtySince || now() } : { dirty: false, dirtySince: 0 }),
      lastError: '',
      lastSyncAt: now(),
      ...(isQuestion(pause) ? { pause: null } : {}),
    })
    if (unsent)
      await scheduleAlarm()
    logger.log(unsent ? 'pull ok, with an upload still to make, gen' : 'pull ok, gen', remote!.g)
  }

  async function enable(): Promise<SetSyncResult> {
    // Forget any prior agreement, so the first pull weighs the cloud copy
    // against this browser's settings afresh. The ID turning sync off gave
    // this browser stays: it seeds under it, or takes the ID of whichever copy
    // it joins, and keeps it over a copy that has none. It writes under a new
    // device ID: the settings it holds now may hold none of its own earlier
    // uploads, which its next would otherwise be counted as built on.
    const { meta: { i } } = await meta.get(['meta'])
    await meta.set({ enabled: true, deviceId: randomId(), meta: { g: 0, h: '', w: '', ...(i ? { i } : {}) }, base: null, fork: null, seen: null, lastError: '', pause: null })
    await noteCopy(NONE)

    const remote = await readManifest()
    if (!remote) {
      await push() // seed the cloud from this device
      return { ok: true }
    }
    if (remote.v > version()) {
      // Refuse rather than pause: this browser was never syncing, so there's
      // nothing to resume, and a switch left on would suggest otherwise.
      await meta.set({ enabled: false })
      return { ok: false, reason: 'newer-version', remoteVersion: remote.v, version: version() }
    }
    // The copy can replace every setting here, now or once a compatible copy
    // arrives, so they are backed up first, whatever daily backups say.
    const backup = await backUp('pre-sync')
    if (remote.v < version()) {
      // Not adopted, and not seeded over either: nothing here has been agreed.
      await meta.set({ pause: { reason: 'older-cloud', remoteVersion: remote.v } })
      return { ok: true }
    }
    await pull({ firstBackup: backup })
    return { ok: true }
  }

  /**
   * Turning sync off gives this browser a new ID: once sync is on again, it
   * seeds a copy under it, or keeps it over a copy that has none, and its
   * next upload puts it there.
   */
  async function disable(): Promise<SetSyncResult> {
    await alarms.clear(ALARM_PUSH)
    await alarms.clear(ALARM_PULL_RETRY)
    await noteCopy(NONE)
    const { meta: agreed } = await meta.get(['meta'])
    await meta.set({ enabled: false, dirty: false, dirtySince: 0, pause: null, meta: { ...agreed, i: newCopyId(await getDeviceId()) }, base: null, fork: null, seen: null })
    // Cloud data is intentionally left intact — clearing would wipe other devices.
    return { ok: true }
  }

  // -------------------------------------------------------------------------
  // Helpers
  // -------------------------------------------------------------------------

  /**
   * Back up this browser's settings where sync may replace every one of them,
   * whatever daily backups say: as an update is held, as sync turns on over a
   * synced copy, as it asks about a copy another browser started, and as any
   * of those questions is answered by taking the synced settings. Answers what
   * to record of it: one that can't be written doesn't stop what it guards,
   * which then records that it failed. Settings the newest backup of the kind
   * already holds count as backed up: that backup is the one kept for them.
   */
  async function backUp(kind: BackupKind): Promise<BackupRecord> {
    try {
      await backups.create(kind)
      return { backedUp: true, backupFailed: false }
    }
    catch (e) {
      logger.error(`the ${kind} backup could not be written`, e)
      return { backedUp: false, backupFailed: true }
    }
  }

  /**
   * The backups an answer takes as it applies the synced settings: this
   * browser's settings under `kind`, then the day's backup if it is due.
   * Whether they hold this browser's settings now, written or held already.
   */
  async function backUpAnswer(kind: BackupKind): Promise<boolean> {
    if (!(await backUp(kind)).backedUp)
      return false
    try {
      await backups.maybeDaily()
      return true
    }
    catch (e) {
      logger.error('the day\'s backup could not be written', e)
      return false
    }
  }

  /**
   * Record what a read of the synced copy found (`sync.inconsistent`): which
   * upload of it can't be read whole, when that upload was first read so, and
   * once the wait is up, whether this browser's own settings can replace it.
   * Each such upload's first read sets an alarm to read it again when its
   * wait is up, since a copy whose rest never arrives changes nothing that
   * would wake the engine. Answers the record: null unless the copy was read
   * partial.
   */
  async function noteCopy(found: CopyFound): Promise<Inconsistency | null> {
    const { inconsistent } = await meta.get(['inconsistent'])
    if (found.read !== 'partial' && !inconsistent)
      return null
    const ownReplaces = found.read === 'partial' && await ownCopyReplaces(await deps.readOptions(), defaults, version())
    const next = nextInconsistency(inconsistent, found, now(), ownReplaces)
    if (!isDeepEqual(next, inconsistent)) {
      await meta.set({ inconsistent: next })
      if (next?.overdue)
        logger.warn('the synced copy still can\'t be read whole past the wait')
    }
    if (!next)
      await alarms.clear(ALARM_CONSISTENCY)
    else if (next.since !== inconsistent?.since)
      await armRecheck(next)
    return next
  }

  /** Read the synced store as it stands, and record what was found, while sync is on. */
  async function readStore(): Promise<Inconsistency | null> {
    const { enabled, staleBuild } = await meta.get(['enabled', 'staleBuild'])
    if (!enabled || staleBuild)
      return null
    return noteCopy(await checkCopy(await sync.get(null), version()))
  }

  /** Read the synced copy again once `record`'s wait is up. */
  async function armRecheck(record: Inconsistency | null): Promise<void> {
    const wait = recheckIn(record, now())
    if (wait !== null)
      await alarms.create(ALARM_CONSISTENCY, { delayInMinutes: wait / 60_000 })
  }

  /**
   * Record a version pause, unless it's already recorded. A held update keeps
   * its place over `older-cloud`: the question it asks the reader still stands,
   * and answering it is what moves this browser on.
   */
  async function pauseFor(next: Extract<SyncPause, { reason: 'newer-version' | 'older-cloud' }>): Promise<void> {
    const { pause } = await meta.get(['pause'])
    if (pause?.reason === 'held' && next.reason === 'older-cloud')
      return
    if (isDeepEqual(pause, next))
      return
    await meta.set({ pause: next })
    logger.warn('sync paused', next)
  }

  /**
   * Keep this browser's settings as the ones it agreed on, where it keeps none
   * it can use and they are exactly those: they hash to the agreement's own,
   * and `copy`, the synced copy as just read, is the upload agreed with, at
   * this build's sync version. A browser updated from a build that kept none
   * gets its first this way.
   *
   * The copy is what says the settings are in this version's shape. Settings
   * an update's migration has yet to reshape still hash to an agreement made
   * before it, and kept as agreed on at this version, they would make the
   * migration read as this browser's own edits, replayed over whatever another
   * browser has changed since. The copy agreed with before an update that
   * reshapes is at an older sync version, and a newer one is another upload.
   */
  async function seedBase(copy: Manifest | null): Promise<void> {
    const { meta: agreed, base } = await meta.get(['meta', 'base'])
    if (!copy || copy.v !== version() || copy.g !== agreed.g || copy.w !== agreed.w || agreedSettings(base, agreed.h))
      return
    const held = pruneToSynced(await deps.readOptions(), defaults)
    if (hashOf(held) === agreed.h)
      await meta.set({ base: { v: version(), settings: held } })
  }

  /**
   * The settings kept as agreed on, where they can be merged against: they
   * hash to `agreedHash`, the agreement's own, and were kept at the sync
   * version this build speaks.
   */
  function agreedSettings(base: AgreedSettings | null, agreedHash: string): Partial<Options> | null {
    return base && base.v === version() && hashOf(base.settings) === agreedHash ? base.settings : null
  }

  /**
   * A copy read partial is read again shortly, a few times over: its parts
   * may still be arriving. Answers whether those reads are used up.
   */
  async function readAgain(): Promise<boolean> {
    if (pullRetries < MAX_PULL_RETRIES) {
      pullRetries++
      await alarms.create(ALARM_PULL_RETRY, { delayInMinutes: PULL_RETRY_MIN })
      logger.log('pull incomplete, retry', pullRetries)
      return false
    }
    pullRetries = 0
    logger.log('pull incomplete, waiting on the rest')
    return true
  }

  /** Is `copy` the upload this browser agrees with, and one it wrote itself? */
  function ownUpload(copy: Manifest, agreed: SyncMeta['meta'], device: string): boolean {
    return copy.w === agreed.w && deviceOf(copy.w) === device
  }

  /** The copies kept once `latest` are: those, then `earlier`, one for each set of uploads held, as many as are kept. */
  function keeping(latest: ForkCopy[], earlier: ForkCopy[]): ForkCopy[] {
    const copies: ForkCopy[] = []
    for (const copy of [...latest, ...earlier]) {
      if (!copies.some(kept => holdsAll(kept.c, copy.c) && holdsAll(copy.c, kept.c)))
        copies.push(copy)
    }
    return copies.slice(0, FORKS_KEPT)
  }

  /**
   * What places a synced copy beside this browser: the uploads its settings
   * hold (`holds`), the copies it keeps to merge against (`kept`), and the
   * two as the decisions read them. What it kept beside another agreement
   * than the one it holds now is of settings a build that keeps none has
   * since replaced. The upload agreed with says what it holds where `copy`,
   * the synced copy as just read, is still that upload; otherwise the count
   * starts from it. And the settings kept as agreed on stand in for the
   * copies: a browser that last agreed on a build that kept none shared
   * those last.
   */
  function placed(fork: ForkPoint | null, seen: SeenRecord | null, base: AgreedSettings | null, agreed: SyncMeta['meta'], device: string, copy: Manifest | null): { kept: ForkCopy[], holds: Seen, lineage: Lineage } {
    const holds: Seen = seen && seen.at === agreed.w
      ? { ...(seen.e ? { e: seen.e } : {}), c: seen.c, ...(seen.merged ? { merged: true } : {}) }
      : copy && copy.w === agreed.w && copy.v === version() ? seenOf(copy) : seenFrom(agreed)
    const settings = agreedSettings(base, agreed.h)
    const kept = fork?.v === version() && fork.at === agreed.w
      ? fork.copies
      : settings && agreed.g > 0 ? [{ c: holds.c, settings }] : []
    return { kept, holds, lineage: { device, forks: kept.map(copy => copy.c), seen: holds } }
  }

  async function currentHash(): Promise<string> {
    return hashOf(pruneToSynced(await deps.readOptions(), defaults))
  }

  async function readManifest(): Promise<Manifest | null> {
    const got = await sync.get(MANIFEST_KEY)
    return (got[MANIFEST_KEY] as Manifest | undefined) ?? null
  }

  async function scheduleAlarm(): Promise<void> {
    if (await alarms.get(ALARM_PUSH)) {
      // Don't keep deferring forever — once past the ceiling, let the pending alarm fire.
      const { dirtySince } = await meta.get(['dirtySince'])
      if (now() - dirtySince > MAX_WAIT_MS)
        return
    }
    await alarms.create(ALARM_PUSH, { delayInMinutes: DEBOUNCE_MIN })
  }

  /** A new ID for a synced copy, as unique as a writer token: the device's ID and a random part. */
  function newCopyId(device: string): string {
    return `${device}.${randomId()}`
  }

  async function getDeviceId(): Promise<string> {
    let { deviceId: id } = await meta.get(['deviceId'])
    if (!id) {
      id = randomId()
      await meta.set({ deviceId: id })
    }
    return id
  }

  return { onStorageChanged, onAlarm, start, init, setEnabled, resolveHeld, replaceSyncedCopy, clearSyncedData, getUsage, getStatus, idle }
}

export type SyncEngine = ReturnType<typeof createSyncEngine>

/** The hash an agreement keeps of pruned settings. */
function hashOf(pruned: Partial<Options>): string {
  return hash(canonicalStringify(pruned))
}

/**
 * The error an earlier build kept once its retries of a copy it couldn't read
 * whole ran out. A whole read that raises a question ends it. Any other error
 * stays: a question sends and applies nothing, so an upload that failed, as
 * one over the quota does, has still failed.
 */
const UNREAD_COPY_ERROR = 'Could not read synced data (incomplete).'

function readErrorGone(lastError: string): Partial<Pick<SyncMeta, 'lastError'>> {
  return lastError === UNREAD_COPY_ERROR ? { lastError: '' } : {}
}

/** What a question records of the backup taken for it. */
type BackupRecord = Pick<Extract<SyncPause, { reason: 'first-sync' }>, 'backedUp' | 'backupFailed'>

function isQuestion(pause: SyncPause | null): pause is Question {
  return pause?.reason === 'held' || pause?.reason === 'first-sync'
}

/** The kind a question's backups are kept as: turning sync on's are `pre-sync`; any other is asked while sync is on, and holds the copy. */
function questionBackupKind(pause: Question): BackupKind {
  return pause.reason === 'first-sync' && !pause.otherCopy ? 'pre-sync' : 'sync-held'
}

/** A pause that lifts once this browser and the cloud copy speak the same sync version. */
function isVersionPause(pause: SyncPause | null): boolean {
  return pause?.reason === 'newer-version' || pause?.reason === 'older-cloud'
}

function pickChunks(items: Record<string, unknown>): Record<string, string> {
  const out: Record<string, string> = {}
  for (const [k, v] of Object.entries(items)) {
    if (isChunkKey(k) && typeof v === 'string')
      out[k] = v
  }
  return out
}

function quotaHint(msg: string): string {
  return /quota/i.test(msg)
    ? 'Settings are too large to sync — remove tracked lists, rules or work marks you no longer need.'
    : `Sync failed: ${msg}`
}
