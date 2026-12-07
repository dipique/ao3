import type { Options } from './options.ts'
import type { Line, Manifest, Placing, Upload } from './syncCodec.ts'
import type { PullLoss } from './syncGuard.ts'
import type { SyncPause } from './syncMeta.ts'

import { buildLocalUpdate, diffOptions, lineOf, pruneToSynced, SYNC_SCHEMA_VERSION } from './syncCodec.ts'
import { assessPull } from './syncGuard.ts'

/**
 * Pure conflict-resolution logic, kept browser-free so every interleaving can be
 * unit-tested headlessly. The engine ({@link file://./syncCore.ts}) is a thin
 * I/O shell that reads state, calls these, and acts on the verdict.
 *
 * Invariant: the generation counter is a *monotonic hint*, never a version
 * identity. Two devices can race to the same generation with different content;
 * the writer token `w` is the tie-breaker, and the engine confirms a push with a
 * read-back (compare-after-write) so a lost race converges to a pull instead of
 * silently diverging.
 *
 * **The sync version gates everything else.** A cloud copy written at a higher
 * {@link SYNC_SCHEMA_VERSION} than this build's is `'blocked'`: this build can't
 * be trusted to read it or to write over it, so it waits to be updated. A copy
 * written at a lower version is never adopted — the build that wrote it didn't
 * know everything this one syncs, and adopting its copy is how a browser comes
 * to hold defaults it then pushes as fact. A browser that has synced before
 * overwrites such a copy with its own state (moving the cloud up to its version);
 * one that never has `'wait'`s for a browser that can.
 */

export interface LocalMeta {
  /** generation this device's working copy last agreed with */
  g: number
  /** content hash this device last agreed with */
  h: string
  /** writer token this device last agreed with */
  w: string
  /**
   * ID of the synced copy this device last agreed with ({@link Manifest.i}),
   * kept over a copy that carries none. Turning sync off replaces it with a
   * new one, which the browser keeps until it agrees with a copy that has an
   * ID. Absent on a browser that synced on a build from before the ID and has
   * met no copy with one since.
   */
  i?: string
  /**
   * The *Keep* the agreed upload's line comes from ({@link Manifest.p}),
   * which this browser's next upload carries on, as it does `o`. Where it is
   * this browser's own *Keep* (or its settings sent over a copy holding
   * nothing beyond defaults), a copy under the agreed ID that never saw it is
   * weighed as one another browser started (see {@link weighCopy}). An
   * agreement from before the line carries none, and remembers no *Keep*.
   */
  p?: Upload
  /** The agreed upload's {@link Manifest.o}. */
  o?: Upload
}

/**
 * `merge` takes the copy as `pull` does, and merges it with this browser's
 * settings against the ones that hold just what both do
 * ({@link settingsHolding}): neither holds the other. From a pull,
 * `push` is an upload this browser owes: its settings again, for a browser
 * that can merge them, or over a copy they already hold.
 */
export type Decision = 'noop' | 'push' | 'pull' | 'merge' | 'blocked' | 'wait'

/**
 * What places a synced copy beside this browser's settings ({@link kinOf}):
 * its device's ID, what each copy it keeps to merge against held, latest
 * first, and the uploads its settings hold.
 */
export interface Lineage {
  device: string
  forks: Count[]
  seen: Seen
}

/** Is the remote payload a version this device's working copy hasn't adopted yet? */
export function isRemoteNewer(remote: Manifest, local: LocalMeta): boolean {
  if (remote.g !== local.g)
    return remote.g > local.g
  // Same generation but a different writer token => a same-gen overwrite race.
  // Resolve deterministically (lexicographically larger token wins) so every
  // device converges on the same winner.
  if (remote.w !== local.w)
    return remote.w > local.w
  return false
}

/**
 * Decide what a push attempt should actually do. `localHash` is the hash of the
 * current pruned local options (compared against `local.h` to detect changes);
 * `version` is the sync version this build speaks. With `lineage`, a copy that
 * can be placed beside this browser's settings is answered as it stands
 * ({@link decideFromKin}), whether or not anything changed here.
 */
export function decidePush(local: LocalMeta, remote: Manifest | null, localHash: string, version = SYNC_SCHEMA_VERSION, lineage?: Lineage): Decision {
  if (remote && remote.v > version)
    return 'blocked'
  // An older build's copy: replace it if this browser holds agreed state of its
  // own, whether or not anything changed here.
  if (remote && remote.v < version)
    return local.g > 0 ? 'push' : 'wait'

  const placed = remote && decideFromKin(local, remote, lineage)
  if (placed)
    return placed

  // A merge no upload holds yet is unsent too, where it changed nothing here.
  const unsent = localHash !== local.h || !!lineage?.seen.merged
  if (!unsent)
    return remote && isRemoteNewer(remote, local) ? 'pull' : 'noop'

  // Unpushed local changes, and the cloud advanced under them: take its copy
  // first. The pull merges the changes into it where it can, and they go out
  // as the next upload; where it can't, the copy replaces them.
  if (remote && isRemoteNewer(remote, local))
    return 'pull'

  return 'push'
}

/**
 * Decide whether an observed sync change is worth pulling. With `lineage`, a
 * copy that can be placed beside this browser's settings is answered as it
 * stands ({@link decideFromKin}).
 */
export function decidePull(local: LocalMeta, remote: Manifest | null, version = SYNC_SCHEMA_VERSION, lineage?: Lineage): Decision {
  if (!remote)
    return 'noop'
  if (remote.v > version)
    return 'blocked'
  if (remote.v < version)
    return 'wait'
  return decideFromKin(local, remote, lineage) ?? (isRemoteNewer(remote, local) ? 'pull' : 'noop')
}

/**
 * What the {@link Kin} of `remote` says to do with it, or undefined where it
 * says nothing and the generations decide, as over the upload agreed with.
 * It says nothing of a copy that isn't an update to the one agreed with
 * ({@link weighCopy}): another
 * browser's copy, or a *Keep* this browser's never saw, is the reader's to
 * choose over, not settings to merge. Nor of a copy on another line than the
 * agreement's: a *Keep* lies between the two, settings the reader chose
 * whole, which replace what they were chosen over and are replaced by
 * nothing made without them.
 *
 * Two uploads each of which holds something the other doesn't are merged by
 * a browser that kept settings to merge them against. Where only this
 * browser did, it merges, whichever upload is newer. Where both did, the
 * browser whose upload is the older merges and the other uploads again, so
 * one pair is not merged twice, each browser keeping its own value where the
 * two differ. Where only the copy's writer did, this browser uploads again
 * too. So it does over a copy that holds less than its settings do, which
 * then holds everything again.
 *
 * Where neither kept them, the newer upload replaces the other: this browser
 * takes a newer copy, and sends its own again over an older one, which that
 * copy's writer then takes.
 */
function decideFromKin(local: LocalMeta, remote: Manifest, lineage: Lineage | undefined): Decision | undefined {
  if (!lineage || weighCopy(local, remote, lineage.device).weigh !== 'update')
    return undefined
  if (!sameUpload(local.p, remote.p))
    return undefined
  const { kin, both } = kinOf(remote, local, lineage)
  switch (kin) {
    case 'ahead': return 'pull'
    case 'beside': return !both || isRemoteNewer(remote, local) ? 'merge' : 'push'
    case 'behind':
    case 'taken': return 'push'
    case 'unplaced': return isRemoteNewer(remote, local) ? 'pull' : 'push'
    default: return undefined
  }
}

export type FirstPull
  /** The copy holds nothing beyond defaults, and this browser does: its settings are sent over the copy. */
  = | { kind: 'send' }
  /** This browser holds nothing beyond defaults: the copy is adopted. */
    | { kind: 'adopt' }
  /** Adopting the copy would change nothing here. */
    | { kind: 'agree' }
  /**
   * Both hold settings of their own, and they differ: the reader is asked which
   * to keep. `loss` is what adopting the copy would remove where the deletion
   * guard would hold it.
   */
    | { kind: 'ask', loss: PullLoss | null }

/**
 * What the first pull a browser makes with nothing agreed does with the synced
 * copy (`copy`, decoded; `writerKeys`, its manifest's `k`). That is the pull
 * that turning sync on makes, since turning it on forgets any agreement.
 *
 * Adopting a copy replaces every setting here, which is ruinous where this
 * browser holds settings of its own that the copy doesn't, so then the reader
 * chooses. Where neither side loses anything there is nothing to ask: a copy
 * holding nothing beyond defaults (a browser that turned sync on untouched)
 * takes this browser's settings, a browser holding nothing beyond defaults (a
 * new profile) takes the copy, and a copy that would change nothing here is
 * agreed on as it stands. Device-local settings are this browser's alone, and
 * count for neither.
 */
export function decideFirstPull(current: Options, copy: Partial<Options>, defaults: Options, writerKeys?: string[]): FirstPull {
  const holdsSettings = Object.keys(pruneToSynced(current, defaults)).length > 0
  if (Object.keys(copy).length === 0 && holdsSettings)
    return { kind: 'send' }
  const desired = buildLocalUpdate(copy, defaults, current, writerKeys)
  if (Object.keys(diffOptions(current, desired)).length === 0)
    return { kind: 'agree' }
  if (!holdsSettings)
    return { kind: 'adopt' }
  return { kind: 'ask', loss: assessPull(current, desired) }
}

export type CopyWeight
  /**
   * Nothing agreed yet, as sync turns on: {@link decideFirstPull} weighs the
   * copy, whatever its ID. A copy with none leaves this browser the ID turning
   * sync off gave it.
   */
  = | { weigh: 'first', id?: string }
  /**
   * A copy under an ID other than the agreed one: another browser started a
   * synced copy of its own. Taken as an update, it would replace every
   * setting here, so {@link decideFirstPull} weighs it, as it weighs a copy
   * when sync turns on.
   */
    | { weigh: 'other', id: string }
  /** An update to the copy agreed with, or one whose ID can't say otherwise: applied past the deletion guard. */
    | { weigh: 'update', id?: string }

/**
 * How a copy the pull takes is weighed, from the copy's ID and the agreed
 * one. `id` is the ID the agreement takes once it agrees with the copy, by any
 * answer: the copy's, or for a copy without one this browser's own, which its
 * next upload puts on the copy.
 *
 * Where either side has no ID, the copy is an update. A copy with none can't
 * say which copy it was written over. A browser with none synced on a build
 * from before the ID, and can't say which copy it agreed with either: it
 * takes the first copy that has one as an update, so out-of-date settings
 * without an ID give way to a copy with one.
 *
 * Under the agreed ID, where the agreed line comes from this browser's
 * own *Keep*, a copy that never saw that *Keep* is weighed as one another
 * browser started: two browsers that answered *Keep* over one copy before
 * either received the other's upload both uploaded under its ID. `device` is
 * this browser's ID, which tells its own *Keep* apart.
 */
export function weighCopy(agreed: LocalMeta, copy: Pick<Manifest, 'i'> & Line, device = ''): CopyWeight {
  const id = copy.i ?? agreed.i
  if (agreed.g === 0)
    return id ? { weigh: 'first', id } : { weigh: 'first' }
  if (!copy.i)
    return id ? { weigh: 'update', id } : { weigh: 'update' }
  if (agreed.i && agreed.i !== copy.i)
    return { weigh: 'other', id: copy.i }
  const kept = ownKeep(agreed, device)
  if (kept && !sawKeep(kept, copy))
    return { weigh: 'other', id: copy.i }
  return { weigh: 'update', id: copy.i }
}

/** A writer token: the writing device's ID and a random part, so every upload writes one of its own. */
export function writerToken(device: string, random: string): string {
  return `${device}.${random}`
}

/** The ID of the device that wrote the upload `token` names ({@link writerToken}). */
export function deviceOf(token: string): string {
  const dot = token.lastIndexOf('.')
  return dot < 0 ? token : token.slice(0, dot)
}

/**
 * The uploads a copy holds, as {@link Manifest.c} counts them: for each
 * device, the generation of the latest upload of its changes.
 */
export type Count = Record<string, number>

/** Does a copy counting `count` hold every upload `other` counts? */
export function holdsAll(count: Count, other: Count): boolean {
  return Object.entries(other).every(([device, g]) => (count[device] ?? 0) >= g)
}

/** The uploads two copies both hold. */
export function heldByBoth(one: Count, other: Count): Count {
  const both: Count = {}
  for (const [device, g] of Object.entries(one)) {
    const least = Math.min(g, other[device] ?? 0)
    if (least > 0)
      both[device] = least
  }
  return both
}

/** The uploads either of two copies holds. */
function heldByEither(one: Count, other: Count): Count {
  const either = { ...one }
  for (const [device, g] of Object.entries(other))
    either[device] = Math.max(either[device] ?? 0, g)
  return either
}

/**
 * The settings that hold just the uploads `target` counts, from the copies
 * `kept`, latest first: the one that holds just those, or several that hold
 * no others, merged. Two of them merge against the settings that hold just
 * what both do, found the same way. Undefined where the kept copies don't
 * come to `target`.
 */
export function settingsHolding<T>(target: Count, kept: { c: Count, settings: T }[], merge: (base: T, one: T, other: T) => T): T | undefined {
  const exact = kept.find(copy => holdsAll(copy.c, target) && holdsAll(target, copy.c))
  if (exact)
    return exact.settings
  let made: { c: Count, settings: T } | undefined
  for (const copy of kept) {
    if (!holdsAll(target, copy.c) || (made && holdsAll(made.c, copy.c)))
      continue
    if (!made || holdsAll(copy.c, made.c)) {
      made = copy
      continue
    }
    const base = settingsHolding(heldByBoth(made.c, copy.c), kept, merge)
    if (base !== undefined)
      made = { c: heldByEither(made.c, copy.c), settings: merge(base, made.settings, copy.settings) }
  }
  return made && holdsAll(made.c, target) ? made.settings : undefined
}

/**
 * The uploads a browser's settings hold, as {@link Manifest.c} and
 * {@link Manifest.e} say of a copy. `merged` where they hold two uploads made
 * beside each other, which no upload holds both of until this browser's next.
 */
export interface Seen {
  e?: Upload
  c: Count
  merged?: true
}

/** What a browser holds once it has taken `copy` whole. A copy that counts nothing is where the count starts. */
export function seenOf(copy: Upload & Pick<Manifest, 'c' | 'e'>): Seen {
  if (!copy.c)
    return seenFrom(copy)
  return { ...(copy.e ? { e: { g: copy.e.g, w: copy.e.w } } : {}), c: { ...copy.c } }
}

/** What a browser that agrees with `agreed` holds where it kept no count it can use: that upload, which its count starts from. */
export function seenFrom(agreed: Upload): Seen {
  return agreed.g > 0 ? { e: { g: agreed.g, w: agreed.w }, c: {} } : { c: {} }
}

/** Do two counts start from the same upload, so that they can be compared? */
export function countAlike(seen: Seen, other: Seen): boolean {
  return sameUpload(seen.e, other.e)
}

/** What a browser holds once it has merged a copy holding `other` into settings holding `seen`. */
export function joinSeen(seen: Seen, other: Seen): Seen {
  return { ...(seen.e ? { e: seen.e } : {}), c: heldByEither(seen.c, other.c), merged: true }
}

/**
 * What an upload holds, made from settings holding `seen`. One that carries
 * changes of its device's own (`own`, the device and the upload's
 * generation) counts as that device's latest. One that carries none, a merge
 * of two uploads or settings sent again, holds what it was made from and no
 * more, so two browsers that merge the same two uploads hold the same.
 */
export function uploadSeen(seen: Seen, own?: { device: string, g: number }): Seen {
  return { ...(seen.e ? { e: seen.e } : {}), c: own ? { ...seen.c, [own.device]: own.g } : { ...seen.c } }
}

/**
 * How a synced copy stands to this browser:
 *
 * - `same`: it is the upload agreed with.
 * - `ahead`: it holds every upload this browser's settings hold.
 * - `behind`: this browser's settings hold every upload it holds, and more.
 * - `beside`: each holds an upload the other doesn't, and this browser can
 *   merge the two: it kept the settings that hold just what both do, or
 *   copies that merge into them. `both` where the copy's writer can too.
 * - `taken`: each holds an upload the other doesn't, and only the copy's
 *   writer can merge the two.
 * - `unplaced`: each holds an upload the other doesn't, and neither browser
 *   kept settings the two can be merged against.
 * - `unknown`: the copy can't be compared. It counts no uploads, or counts
 *   from another upload than this browser does.
 */
export type Kin = 'same' | 'ahead' | 'behind' | 'beside' | 'taken' | 'unplaced' | 'unknown'

/**
 * The {@link Kin} of `copy` to a browser that agrees with the upload
 * `agreed`, from what each holds ({@link Seen}) and the copies each keeps.
 *
 * Two sets of settings merge against the settings that hold just the uploads
 * both do. Against older ones, a change both took and one then undid would
 * read as the other's own, and come back. A browser keeps the copies its
 * settings were made from, and merges where they come to those settings
 * ({@link settingsHolding}); the copy says which its writer keeps
 * ({@link Manifest.f}), so the same is known of the writer.
 */
export function kinOf(copy: Upload & Placing, agreed: Upload, { forks, seen }: Pick<Lineage, 'forks' | 'seen'>): { kin: Kin, both?: true } {
  if (copy.w === agreed.w)
    return { kin: 'same' }
  const counted = copy.c
  if (!counted || !countAlike(seenOf(copy), seen))
    return { kin: 'unknown' }
  if (holdsAll(counted, seen.c))
    return { kin: 'ahead' }
  if (holdsAll(seen.c, counted))
    return { kin: 'behind' }
  const shared = heldByBoth(seen.c, counted)
  const merges = (kept: Count[]): boolean => settingsHolding(shared, kept.map(c => ({ c, settings: true })), () => true) === true
  const there = merges(copy.f ?? [])
  if (merges(forks))
    return there ? { kin: 'beside', both: true } : { kin: 'beside' }
  return { kin: there ? 'taken' : 'unplaced' }
}

/**
 * The line an upload carries ({@link Line}). A *Keep*, or settings sent over
 * a copy holding nothing beyond defaults, starts one of its own: `keep` is
 * that upload, chosen over a copy whose line is `over`. Any other upload
 * carries on the line of `agreed`, the upload its writer agreed with.
 */
export function uploadLine(agreed: Line, keep?: { upload: Upload, over: Line }): Line {
  if (keep)
    return lineOf({ p: keep.upload, o: keep.over.p })
  return lineOf(agreed)
}

/** This browser's own *Keep*, where the line it agrees with comes from one. */
function ownKeep(agreed: LocalMeta, device: string): Upload | undefined {
  return agreed.p && deviceOf(agreed.p.w) === device ? agreed.p : undefined
}

/**
 * Whether `copy` saw the *Keep* `kept`: its line comes from it, or from
 * a *Keep* chosen over a copy whose line did.
 */
function sawKeep(kept: Upload, copy: Line): boolean {
  return [copy.p, copy.o].some(upload => sameUpload(upload, kept))
}

/** Whether two uploads are one, or neither is there. */
export function sameUpload(a: Upload | undefined, b: Upload | undefined): boolean {
  return a?.g === b?.g && a?.w === b?.w
}

/**
 * The ID an upload writes on the synced copy, which the agreement takes once
 * the upload lands. `force` is one the reader chose over the copy, or one
 * sent over a copy holding nothing beyond defaults: it goes under the copy's
 * ID, so the browsers that agreed with that copy take it as an update.
 *
 * Otherwise it is the agreed ID. A browser with none writes over the copy it
 * agreed with under that copy's ID, which a build from before the ID agreed
 * with but didn't record, and none over a copy at this sync version that has
 * none, which can't say which copy it was written over either. Over an empty
 * store, or a copy at an older sync version, which is never adopted, it
 * starts a copy of its own, and over a copy whose ID it never agreed with (an
 * older generation, which isn't pulled) it writes over one another browser
 * started: each under a new ID, from `fresh`.
 */
export function uploadId(agreed: LocalMeta, remote: Manifest | null, force: boolean, fresh: () => string, version = SYNC_SCHEMA_VERSION): string | undefined {
  if (force && remote?.i)
    return remote.i
  if (agreed.i)
    return agreed.i
  if (remote?.i && remote.g === agreed.g && remote.w === agreed.w)
    return remote.i
  if (remote && !remote.i && remote.v >= version)
    return undefined
  return fresh()
}

/**
 * Whether the question a copy another browser started raised has gone: the
 * cloud holds a copy under this browser's agreed ID again, one that saw its
 * own *Keep* where its line comes from one: its own seed landing after the
 * other browser's, say, or its own *Keep* upload after one that never saw
 * it. The engine asks only of a copy no newer than its agreement. The copy it
 * asked about isn't there to use or keep.
 */
export function questionGone(pause: SyncPause | null, agreed: LocalMeta, remote: Manifest | null, device = ''): boolean {
  return pause?.reason === 'first-sync' && pause.otherCopy === true && !!agreed.i && remote?.i === agreed.i
    && weighCopy(agreed, remote, device).weigh === 'update'
}

/** A pause that waits on the reader's answer: nothing is applied or pushed until they give it. */
export type Question = Extract<SyncPause, { reason: 'held' | 'first-sync' }>

/**
 * Whether taking the synced settings is refused, where the backups it takes
 * of this browser's settings as it applies them were `written` or not: the
 * question to record if it is, else null. A backup that would repeat the
 * newest of its kind counts as written, since that one holds them.
 *
 * Where one was due and couldn't be written, the first press applies nothing,
 * and the question records that this browser's settings aren't backed up, so
 * it says so. Once it says so, the reader answers knowing it, and a press goes
 * ahead whatever its backups do.
 */
export function refuseUnbacked(pause: Question, written: boolean): Question | null {
  if (written || pause.backupFailed)
    return null
  return { ...pause, backedUp: false, backupFailed: true }
}
