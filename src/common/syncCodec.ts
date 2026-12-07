import { isDeepEqual } from '@antfu/utils'

import type { Options } from './options.ts'

/**
 * Pure, browser-free codec for the synced-options payload. Everything here is a
 * plain function over plain data so the whole thing is unit-testable headlessly
 * (`node --test`) — `CompressionStream`/`btoa` are globals in Node 18+.
 *
 * Pipeline:
 *   prune defaults  ->  canonical JSON  ->  deflate-raw  ->  base64  ->  chunks
 * plus a self-validating manifest (chunk count + generation + content hash +
 * writer token) so a reader can detect a half-propagated or stale chunk set.
 */

/**
 * The sync compatibility version, stamped into every manifest as `v`. A browser
 * only syncs with copies at its own version: a higher one pauses it until the
 * extension is updated, and a lower one is never adopted (see `syncDecide.ts`).
 * Every build since sync first shipped refuses a higher `v`, so a bump reaches
 * old installs without them changing.
 *
 * **Bump it whenever an older build at this version could lose or misread what
 * a newer one syncs** — which is any change to the synced options' shape:
 *
 * - a synced option added, removed or renamed. Additions count too: a build that
 *   doesn't know an option leaves it out of its copy and out of its key list, a
 *   browser adopting that copy holds the option at its default, and its next
 *   push claims that default for everyone;
 * - an option's structure changed (a boolean became an object, a list's entries
 *   gained a field its default shows);
 * - an option moved in or out of {@link LOCAL_ONLY}.
 *
 * `test/sync/compat.test.mjs` fails on all of those, by comparing the synced
 * shape against the one recorded for this version. It can't see a change in
 * meaning that keeps the same shape, or a new field on list entries that no
 * default shows (a new optional field on a rule, say) — bump for those by hand.
 *
 * 6 was one of those: tracked lists gained `type`, `entity` and a view `filter`,
 * and the default `lists` is empty, so the recorded shape didn't move. An older
 * build would read a filtered list as unfiltered.
 *
 * 9 was another: `trackedLists.lists` holds only the lists tracked right now,
 * each list's title kept in a saved-list record that never syncs. An older build
 * adopting such a copy would drop the untracked lists it still holds as
 * entries, titles and all; at a version it doesn't speak, it waits instead.
 *
 * 12 was another, though the options didn't move: a build at 11 from before
 * the manifest's {@link Manifest.i} would take a copy another browser started
 * as an update, and pass it on without its ID, which every browser holding
 * one takes as an update too. It carries no line ({@link Manifest.p}) on
 * either. At 12 it waits, and every copy at 12 carries an ID.
 */
export const SYNC_SCHEMA_VERSION = 23

/** Hard quota of `chrome.storage.sync` (bytes), shared by Chrome and Firefox. */
export const QUOTA_BYTES = 102_400

/** Per-item limit is 8192 bytes incl. key+quotes; stay comfortably under it. */
export const CHUNK_SIZE = 8000

/** Manifest item key (kept short — keys count against the per-item quota). */
export const MANIFEST_KEY = 'om'

/** Chunk item keys are `o0`, `o1`, … */
export const CHUNK_PREFIX = 'o'

/**
 * Option keys never written to sync. `theme` is handled specially (only
 * `theme.chosen` syncs, never the device-derived `theme.current`); `user` is the
 * per-device logged-in AO3 account, `verbose` is a local debug toggle,
 * `savedLists` holds this browser's saved lists, which reach another browser
 * only while they are tracked, as `trackedLists` entries,
 * `impersonateUserRequests` risks the reader's AO3 account, so it is turned on
 * one browser at a time, knowingly, and `bookmarkedSettings` are shortcuts on
 * this browser's options page. `markGridPinned` is how the rating grid behaves
 * in this browser, and `showOriginalTags` is a passing switch for fixing filters
 * on the page in front of the reader.
 */
export const LOCAL_ONLY = new Set<keyof Options>(['user', 'verbose', 'savedLists', 'impersonateUserRequests', 'bookmarkedSettings', 'markGridPinned', 'showOriginalTags'])

export interface Manifest {
  /** schema version */
  v: number
  /** chunk count — the authoritative number of `o*` items to reassemble */
  n: number
  /** generation counter (monotonic hint, not an identity) */
  g: number
  /** content hash of the canonical pruned payload */
  h: string
  /** writer token for compare-after-write conflict detection */
  w: string
  /**
   * The option keys the writing device knew about. Lets a reader tell "absent
   * because it equals the default" from "absent because that device has never
   * heard of it" — see {@link buildLocalUpdate}. Optional: payloads written
   * before this field existed don't carry it, and older readers ignore it (which
   * is why adding it doesn't need a schema-version bump).
   */
  k?: string[]
  /**
   * The synced copy's ID: the same through every upload over the copy, and
   * new only where a browser starts a copy of its own, or gives one that has
   * none the ID turning sync off gave it. A browser keeps the ID
   * of the copy it agreed with, so it can tell an update to that copy from a
   * copy another browser started (see `weighCopy` in `syncDecide.ts`).
   * Copies written by a build at an older sync version from before it carry
   * none.
   */
  i?: string
  /**
   * The *Keep* this upload's line comes from: the upload itself for a *Keep*,
   * or for settings sent over a copy holding nothing beyond defaults;
   * otherwise the one the upload its writer agreed with carries. None where
   * no *Keep* is in its line, as in a seed's. A browser whose line comes from
   * its own *Keep* weighs a copy that saw it in neither this nor
   * {@link Manifest.o} as one another browser started (see `weighCopy` in
   * `syncDecide.ts`).
   */
  p?: Upload
  /**
   * For a *Keep*, or settings sent, the {@link Manifest.p} of the copy chosen
   * over, as read at the press; every upload in its line carries it on. None
   * where that copy carries none.
   */
  o?: Upload
  /**
   * What the writer keeps to merge against: of each copy whose settings it
   * keeps beside this upload's own, the uploads that copy held, as
   * {@link Manifest.c} counts them. A browser reads from it whether the
   * writer can merge this browser's settings with its own (see `kinOf` in
   * `syncDecide.ts`). None on a *Keep*, on settings sent over a copy, or from
   * a writer that keeps no other copy. Optional, as {@link Manifest.k} is.
   */
  f?: Record<string, number>[]
  /**
   * The uploads this copy holds: for each device whose changes it holds, the
   * generation of the latest upload of that device's changes that this one
   * was made with. A copy holds an upload whose device it counts at that
   * upload's generation or later, since each device's uploads are built one
   * on the last. An upload that carries no change of its writer's own, a
   * merge of two others or settings sent again, counts what it was made from
   * and no more. Optional, as {@link Manifest.k} is: a build that doesn't
   * count writes none, and a copy without one can't be placed.
   */
  c?: Record<string, number>
  /**
   * The upload {@link Manifest.c} counts from: every upload it counts was
   * made from that one, which every copy counting from it holds. None where
   * the count starts with the synced copy itself. Two copies are compared
   * only where they count from the same upload.
   */
  e?: Upload
}

/** What places a copy among the uploads made beside it. */
export type Placing = Pick<Manifest, 'f' | 'c' | 'e'>

/**
 * One upload of the synced copy, told apart by its manifest's generation and
 * writer token: every upload writes a token of its own.
 */
export interface Upload { g: number, w: string }

/** The line an upload carries, or an agreement carries on: {@link Manifest.p} and {@link Manifest.o}. */
export type Line = Pick<Manifest, 'p' | 'o'>

/** `of`'s line alone, with a key only for what it carries: a manifest's, say, or an agreement's. */
export function lineOf(of: Line): Line {
  return {
    ...(of.p ? { p: { g: of.p.g, w: of.p.w } } : {}),
    ...(of.o ? { o: { g: of.o.g, w: of.o.w } } : {}),
  }
}

/** `of`'s placing alone, with a key only for what it carries. */
export function placingOf(of: Placing): Placing {
  return {
    ...(of.f ? { f: of.f.map(count => ({ ...count })) } : {}),
    ...(of.c ? { c: { ...of.c } } : {}),
    ...(of.e ? { e: { g: of.e.g, w: of.e.w } } : {}),
  }
}

export type DecodeResult
  = | { ok: true, options: Partial<Options> }
    | { ok: false, reason: 'incomplete' | 'corrupt' | 'version' | 'empty' }

// ---------------------------------------------------------------------------
// Pruning / canonicalization / hashing
// ---------------------------------------------------------------------------

/** Drop keys equal to their default and the local-only keys; keep only `theme.chosen` from `theme`. */
export function pruneToSynced(options: Options, defaults: Options): Partial<Options> {
  const out: Record<string, unknown> = {}
  for (const key of Object.keys(defaults) as (keyof Options)[]) {
    if (LOCAL_ONLY.has(key))
      continue
    if (key === 'theme') {
      if (options.theme?.chosen !== defaults.theme.chosen)
        out.theme = { chosen: options.theme.chosen }
      continue
    }
    if (!isDeepEqual(options[key], defaults[key]))
      out[key] = options[key]
  }
  return out as Partial<Options>
}

/**
 * Rebuild the full local options from a pruned synced payload: synced values
 * applied over what's on this device, with keys absent from the payload reset to
 * their default — and device-local fields (`theme.current`, `user`, `verbose`)
 * always kept from this device.
 *
 * `writerKeys` is the manifest's {@link Manifest.k}. "Absent from the payload"
 * only means "equals the default" for keys the writing device actually knew
 * about: a device on an older build prunes against its own, smaller set of
 * defaults, so an option it has never heard of is missing for an entirely
 * different reason. Resetting those wiped real data — a whole read-marks list,
 * and the switch that turns the feature on — every time the older device synced.
 *
 * With no key list (a payload written before `k` existed) the two cases are
 * indistinguishable, so absent keys are left alone. A stale setting is
 * recoverable; a deleted list of everything you've read is not. The cost is that
 * a reset-to-default made on such a device stops propagating until it updates.
 */
export function buildLocalUpdate(
  pruned: Partial<Options>,
  defaults: Options,
  existing: Options,
  writerKeys?: string[],
): Options {
  const known = writerKeys ? new Set(writerKeys) : null
  const out = { ...existing } as Options
  // Options is a closed interface with no index signature, so the key-by-key
  // copying below writes through a loose view of the very same object.
  const write = out as unknown as Record<string, unknown>
  for (const key of Object.keys(defaults) as (keyof Options)[]) {
    // theme is rebuilt below; the local-only keys always come from this device.
    if (LOCAL_ONLY.has(key) || key === 'theme')
      continue
    if (key in pruned)
      write[key] = pruned[key]
    else if (known?.has(key))
      write[key] = defaults[key]
  }
  out.theme = { ...defaults.theme, ...(pruned.theme ?? {}), current: existing.theme.current }
  return out
}

/** The options of `desired` that differ from `current`: what applying it writes. */
export function diffOptions(current: Options, desired: Options): Partial<Options> {
  const out: Record<string, unknown> = {}
  for (const key of Object.keys(desired) as (keyof Options)[]) {
    if (!isDeepEqual(current[key], desired[key]))
      out[key] = desired[key]
  }
  return out as Partial<Options>
}

/** The option keys a device writes into {@link Manifest.k} — everything it syncs. */
export function syncedKeys(defaults: Options): string[] {
  return (Object.keys(defaults) as (keyof Options)[]).filter(k => !LOCAL_ONLY.has(k)).sort()
}

/** Recursively key-sorted JSON — order-independent so identical data hashes identically across devices. */
export function canonicalStringify(value: unknown): string {
  return JSON.stringify(sortValue(value))
}

function sortValue(value: unknown): unknown {
  if (Array.isArray(value))
    return value.map(sortValue)
  if (value && typeof value === 'object') {
    // Built from entries, so a key spelled `__proto__` stays a key rather than
    // setting the prototype, and what it holds is part of the string.
    return Object.fromEntries(Object.keys(value).sort().map(key => [key, sortValue((value as Record<string, unknown>)[key])]))
  }
  return value
}

/** cyrb53 — fast, non-cryptographic, 53-bit. Used for change detection / integrity, not security. */
export function hash(str: string, seed = 0): string {
  let h1 = 0xDEADBEEF ^ seed
  let h2 = 0x41C6CE57 ^ seed
  for (let i = 0; i < str.length; i++) {
    const ch = str.charCodeAt(i)
    h1 = Math.imul(h1 ^ ch, 2654435761)
    h2 = Math.imul(h2 ^ ch, 1597334677)
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507)
  h1 ^= Math.imul(h2 ^ (h2 >>> 13), 3266489909)
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507)
  h2 ^= Math.imul(h1 ^ (h1 >>> 13), 3266489909)
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36)
}

// ---------------------------------------------------------------------------
// Compression + base64 (portable — no Uint8Array.toBase64; not in Chrome 120 / FF 117)
// ---------------------------------------------------------------------------

// Not `TransformStream<Uint8Array, Uint8Array>`: the compression streams take the
// wider `BufferSource` on the writable side, so that signature doesn't fit them.
// `BufferSource` also excludes a shared-memory-backed view, hence the explicit
// `Uint8Array<ArrayBuffer>` all the way down this chain.
async function transform(bytes: Uint8Array<ArrayBuffer>, stream: CompressionStream | DecompressionStream): Promise<Uint8Array<ArrayBuffer>> {
  const writer = stream.writable.getWriter()
  // On a decompression error the writable side rejects too; swallow it here so it
  // doesn't surface as an unhandled rejection — the read side's error (below) is
  // the one callers catch.
  writer.write(bytes).catch(() => {})
  writer.close().catch(() => {})
  const buf = await new Response(stream.readable).arrayBuffer()
  return new Uint8Array(buf)
}

const deflateRaw = (bytes: Uint8Array<ArrayBuffer>) => transform(bytes, new CompressionStream('deflate-raw'))
const inflateRaw = (bytes: Uint8Array<ArrayBuffer>) => transform(bytes, new DecompressionStream('deflate-raw'))

function bytesToBase64(bytes: Uint8Array): string {
  let bin = ''
  const STEP = 0x8000
  for (let i = 0; i < bytes.length; i += STEP)
    bin += String.fromCharCode(...bytes.subarray(i, i + STEP))
  return btoa(bin)
}

function base64ToBytes(b64: string): Uint8Array<ArrayBuffer> {
  const bin = atob(b64)
  const bytes = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++)
    bytes[i] = bin.charCodeAt(i)
  return bytes
}

// ---------------------------------------------------------------------------
// Encode / decode / diff
// ---------------------------------------------------------------------------

/**
 * `id` is the copy's {@link Manifest.i}, `line` the line the upload carries
 * ({@link Line}), and `placing` what it holds and what its writer keeps
 * ({@link Placing}); the manifest carries none of them it isn't given.
 */
export async function encode(
  options: Options,
  defaults: Options,
  generation: number,
  token: string,
  version = SYNC_SCHEMA_VERSION,
  id?: string,
  line: Line = {},
  placing: Placing = {},
): Promise<{ chunks: Record<string, string>, manifest: Manifest }> {
  const pruned = pruneToSynced(options, defaults)
  const canonical = canonicalStringify(pruned)
  const h = hash(canonical)
  const b64 = bytesToBase64(await deflateRaw(new TextEncoder().encode(canonical)))

  const chunks: Record<string, string> = {}
  const n = Math.max(1, Math.ceil(b64.length / CHUNK_SIZE))
  for (let i = 0; i < n; i++)
    chunks[`${CHUNK_PREFIX}${i}`] = b64.slice(i * CHUNK_SIZE, (i + 1) * CHUNK_SIZE)

  return { chunks, manifest: { v: version, n, g: generation, h, w: token, k: syncedKeys(defaults), ...(id ? { i: id } : {}), ...lineOf(line), ...placingOf(placing) } }
}

/**
 * Reassemble + validate a sync payload. `items` is the raw `storage.sync` read
 * (manifest under {@link MANIFEST_KEY}, chunks under `o0`…). Reassembly is driven
 * strictly by `manifest.n` so a stale orphan chunk left mid-propagation is
 * ignored. Returns a discriminated result; callers retry on `incomplete`/`corrupt`
 * (normal mid-propagation states) and permanently skip on `version`.
 */
export async function decode(items: Record<string, unknown>, version = SYNC_SCHEMA_VERSION): Promise<DecodeResult> {
  const manifest = items[MANIFEST_KEY] as Manifest | undefined
  if (!manifest || typeof manifest !== 'object' || typeof manifest.n !== 'number')
    return { ok: false, reason: 'empty' }
  if (manifest.v > version)
    return { ok: false, reason: 'version' }

  let b64 = ''
  for (let i = 0; i < manifest.n; i++) {
    const chunk = items[`${CHUNK_PREFIX}${i}`]
    if (typeof chunk !== 'string')
      return { ok: false, reason: 'incomplete' }
    b64 += chunk
  }

  try {
    const str = new TextDecoder().decode(await inflateRaw(base64ToBytes(b64)))
    if (hash(str) !== manifest.h)
      return { ok: false, reason: 'corrupt' }
    return { ok: true, options: JSON.parse(str) as Partial<Options> }
  }
  catch {
    return { ok: false, reason: 'corrupt' }
  }
}

/**
 * The synced options a usage report gives a part of its own, largest first in
 * a typical copy; the rest share one part, `other`. Text replacements and
 * every plain setting together come to a few percent of a heavy reader's copy.
 */
export const USAGE_PARTS = ['trackedLists', 'rules', 'workMarks'] as const satisfies readonly (keyof Options)[]

export type UsagePart = typeof USAGE_PARTS[number] | 'other'

/**
 * How `bytes` of synced storage split between the parts of `payload`, a
 * decoded copy. The copy is compressed whole, so no part has a size of its own
 * in storage: each takes the share of `bytes` that it takes of the parts
 * compressed one by one. The parts add up to `bytes`, and a part the copy
 * leaves out is 0.
 */
export async function splitUsage(payload: Partial<Options>, bytes: number): Promise<Record<UsagePart, number>> {
  const named = new Set<string>(USAGE_PARTS)
  const rest = Object.fromEntries(Object.entries(payload).filter(([key]) => !named.has(key)))
  const weights = await Promise.all(USAGE_PARTS.map(part => part in payload ? compressedSize({ [part]: payload[part] }) : 0))
  const restWeight = Object.keys(rest).length ? await compressedSize(rest) : 0
  const total = weights.reduce((sum, weight) => sum + weight, restWeight)

  const split = {} as Record<UsagePart, number>
  let left = bytes
  USAGE_PARTS.forEach((part, i) => {
    split[part] = total ? Math.floor(bytes * weights[i]! / total) : 0
    left -= split[part]
  })
  split.other = left
  return split
}

async function compressedSize(value: unknown): Promise<number> {
  return (await deflateRaw(new TextEncoder().encode(canonicalStringify(value)))).length
}

/** Compare chunk maps (manifest excluded): which `o*` items to write, which orphans to remove. */
export function diffChunks(
  prev: Record<string, string>,
  next: Record<string, string>,
): { toSet: Record<string, string>, toRemove: string[] } {
  const toSet: Record<string, string> = {}
  for (const [k, v] of Object.entries(next)) {
    if (prev[k] !== v)
      toSet[k] = v
  }
  const toRemove = Object.keys(prev).filter(k => !(k in next))
  return { toSet, toRemove }
}
