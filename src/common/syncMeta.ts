import type { BackupSummary } from './api.ts'
import type { Options } from './options.ts'
import type { Inconsistency } from './syncConsistency.ts'
import type { LocalMeta, Seen } from './syncDecide.ts'
import type { PullLoss } from './syncGuard.ts'

import { createStorage } from './storage.ts'
import { SYNC_META_DEFAULTS } from './syncMetaDefaults.ts'

/**
 * Why this browser has stopped syncing, when it has. Unlike `lastError` (a push
 * or read that failed and will be retried), a pause lasts until something
 * changes: the reader answers, or the extension is updated.
 */
export type SyncPause
  /**
   * An incoming update would remove a large share of this browser's rules,
   * marked works or text replacements (see `syncGuard.ts`). `g`/`w` name the
   * copy being held, so the same copy isn't assessed (and backed up) again.
   * `backedUp` says whether this browser's settings were backed up as it was
   * held, and `backupFailed` that the backup couldn't be written. A hold an
   * older build recorded has no `backupFailed`: it backed up only with daily
   * backups on, so with no backup they were off.
   */
  = | { reason: 'held', g: number, w: string, loss: PullLoss, at: number, backedUp: boolean, backupFailed?: boolean }
  /**
   * Sync was turned on over a synced copy holding settings that differ from
   * this browser's own, and the reader is asked which to keep: until they
   * answer, nothing is applied and nothing pushed. `g`/`w` name the copy asked
   * over, as a hold's do. `backedUp` says whether this browser's settings were
   * backed up as it asked, and `backupFailed` that the backup couldn't be
   * written. `loss` is what using the synced settings would remove where the
   * deletion guard would hold them, which the question then stands in for.
   *
   * `otherCopy`: the same question, asked while sync was on, over a copy
   * another browser started under an ID of its own. Its backups are
   * `sync-held`, since sync holds the copy; turning sync on's are `pre-sync`.
   */
    | { reason: 'first-sync', g: number, w: string, at: number, backedUp: boolean, backupFailed: boolean, loss: PullLoss | null, otherCopy?: true }
  /**
   * The cloud copy was written at a higher sync version than this build speaks.
   * Lifts by itself once the extension is updated.
   */
    | { reason: 'newer-version', remoteVersion: number }
  /**
   * The cloud copy was written at a lower sync version, and this browser has
   * never synced — so it has nothing of its own to replace that copy with, and
   * waits for a browser that has. (One that has synced replaces it straight
   * away, and never pauses for this.)
   */
    | { reason: 'older-cloud', remoteVersion: number }

/**
 * The synced settings a browser agreed with, pruned as an upload prunes them,
 * and the sync version of the build that kept them. A build at another sync
 * version may hold the same settings in another shape, so they are compared
 * against only at the version they were kept at.
 */
export interface AgreedSettings {
  v: number
  settings: Partial<Options>
}

/**
 * A copy whose settings a browser keeps to merge against: the uploads it
 * held ({@link Seen}), and its settings.
 */
export interface ForkCopy {
  c: Record<string, number>
  settings: Partial<Options>
}

/**
 * The copies a browser's settings were made from, which it keeps the
 * settings of, latest first: each copy it took, what each merge came to, and
 * each upload of its own. Two uploads each holding something the other
 * doesn't are merged against the settings that hold just what both do: one
 * of these copies, or several of them merged (see `settingsHolding` in
 * `syncDecide.ts`). `v` is the sync version all were kept at. `at` is the
 * writer token of the upload the browser agreed with as they were kept: a
 * build that keeps none moves the agreement on and leaves them behind, and
 * they are then no longer what its settings were made from.
 */
export interface ForkPoint {
  v: number
  at: string
  copies: ForkCopy[]
}

/** The uploads a browser's settings hold ({@link Seen}), and `at`, as a {@link ForkPoint} keeps it. */
export interface SeenRecord extends Seen {
  at: string
}

/**
 * Device-local sync/backup state and settings. Deliberately kept **out** of the
 * `options` store so it can never leak into the synced payload (and so toggling
 * sync on one device never propagates to others). Lives in `storage.local` under
 * the `sync.` prefix.
 *
 * The noisy engine-internal keys (`meta`, `base`, `fork`, `seen`, `dirty`, `dirtySince`, `deviceId`) are
 * in `ignoredEvents` so the options UI's listener only wakes for user-facing
 * fields (the enabled toggles, last-error, last-sync time, a pause).
 */
export interface SyncMeta {
  /** Master switch — does THIS device replicate options to `storage.sync`? */
  enabled: boolean
  /** Keep daily local backups of the options. */
  backupsEnabled: boolean
  /** How many daily backups to retain. */
  backupCount: number
  /**
   * Every stored backup, newest first, without its options. Kept so listing and
   * pruning backups never has to find them by reading all of `storage.local`,
   * which also holds cached work text and every stored blurb. `null` until the
   * first backup operation on a build that keeps it builds it.
   */
  backups: BackupSummary[] | null

  /**
   * The sync generation/hash/writer-token this device's working copy agrees
   * with, and the ID of the synced copy they belong to, kept over a copy that
   * has none. Turning sync off gives a new ID. Absent where this browser
   * synced on a build from before the ID, until a copy brings one. And the
   * agreed upload's line: the *Keep* it comes from (see {@link LocalMeta}).
   */
  meta: LocalMeta
  /**
   * The synced settings {@link meta} agrees with: what its hash is the hash
   * of. A pull merges this browser's unsent edits against them
   * (`syncMerge.ts`). `null` where this browser agrees with nothing, or last
   * agreed on a build that kept none. Settings that don't hash to the agreed
   * hash are not the agreement's, and are not used; nor are ones kept at
   * another sync version.
   */
  base: AgreedSettings | null
  /**
   * The copies this browser keeps to merge against ({@link ForkPoint}). Its
   * uploads say what each held (`Manifest.f`), so another browser can tell
   * whether this one can merge its settings. `null` where this browser has
   * agreed with nothing since it last forgot its agreement; where it keeps
   * none it can use, the settings it agreed on stand in. Used only at the
   * sync version they were kept at, as {@link base} is, and beside the
   * agreement they were kept with.
   */
  fork: ForkPoint | null
  /**
   * The uploads this browser's settings hold, which its uploads carry
   * (`Manifest.c`). `null` where it agrees with nothing. Used only beside the
   * agreement it was kept with. Otherwise the upload agreed with says what
   * they hold while the synced copy is still that upload, and the count
   * starts from it once another has replaced it.
   */
  seen: SeenRecord | null
  /** An upload is due: a local option change, a merge, or settings to send again for another browser to merge. */
  dirty: boolean
  /** Epoch ms the current dirty streak started (for the max-wait push ceiling). */
  dirtySince: number
  /**
   * Random id for this browser instance (writer-token component), new each
   * time sync turns on or the synced copy is cleared: the uploads it then
   * makes are built on none of its earlier ones.
   */
  deviceId: string

  /** YYYY-MM-DD of the most recent daily backup — cheap daily-dedup without scanning storage. */
  lastBackupDate: string

  /** Why sync is paused on this browser, or `null` when it isn't. */
  pause: SyncPause | null
  /**
   * The synced copy, as this browser last read it, can't be read whole: when
   * it first read it so, and whether that is past the wait. `null` once a
   * whole copy, or none at this sync version, is read, and as sync turns on
   * or off.
   */
  inconsistent: Inconsistency | null
  /**
   * Set when the background found itself running a different build than the one
   * on disk (`build.json`), which Chrome can do for an unpacked extension for as
   * long as nobody reloads it. Nothing syncs while it's set: an old background
   * pushes only the options it knows, and whatever it doesn't know is what other
   * browsers stand to lose. Cleared by the first worker start that matches.
   */
  staleBuild: { running: string, onDisk: string } | null
  /** The on-disk build id the background last reloaded itself for, so it reloads once per build. */
  reloadAttemptedFor: string

  /** Last sync error message surfaced to the UI ('' when healthy). */
  lastError: string
  /** Epoch ms of the last successful push/pull. */
  lastSyncAt: number
}

export const syncMeta = createStorage<SyncMeta>({
  area: 'local',
  name: 'SyncMeta',
  prefix: 'sync.',
  ignoredEvents: ['meta', 'base', 'fork', 'seen', 'dirty', 'dirtySince', 'deviceId', 'lastBackupDate', 'backups', 'reloadAttemptedFor'],
  defaults: SYNC_META_DEFAULTS,
})

// eslint-disable-next-line ts/no-namespace, ts/no-redeclare
export namespace syncMeta {
  export type Id = keyof SyncMeta
}
