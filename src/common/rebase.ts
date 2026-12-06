import { canonicalStringify } from './syncCodec.ts'

/**
 * Three-way merging by one rule, at whatever grain it is applied: what `local`
 * added, changed or removed since `base` keeps `local`'s outcome, and
 * everything else takes `remote`'s. `base` is what both started from, which is
 * what tells an entry removed on one side from one added on the other.
 *
 * It is a rebase, not a symmetric merge: `local`'s changes are replayed over
 * `remote`, so where both changed the same thing, `local`'s change stands.
 */

/** Equal as the sync codec hashes them: key order and absent fields aside. */
export function sameValue(a: unknown, b: unknown): boolean {
  return canonicalStringify(a) === canonicalStringify(b)
}

/** One value: `local`'s where it differs from `base`, else `remote`'s. */
export function rebaseValue<T>(base: T, local: T, remote: T): T {
  return sameValue(local, base) ? remote : local
}

/**
 * An object, field by field ({@link rebaseValue}), leaving out `skip`. A field
 * absent from the side it is taken from is absent from the result.
 */
export function rebaseFields<T extends object>(base: Partial<T>, local: T, remote: T, skip: readonly (keyof T)[] = []): T {
  return eachField(local, remote, skip, field => rebaseValue(base[field], local[field], remote[field]))
}

/**
 * A value, at the finest grain plain objects give it: where `local` and
 * `remote` are both objects, field by field, and so on down. Anything else, a
 * list included, is one value ({@link rebaseValue}).
 */
export function rebaseDeep<T>(base: T | undefined, local: T, remote: T): T {
  return isRecord(local) && isRecord(remote)
    ? rebaseRecords(isRecord(base) ? base : {}, local, remote) as T
    : rebaseValue(base as T, local, remote)
}

type Fields = Record<string, unknown>

function rebaseRecords(base: Fields, local: Fields, remote: Fields): Fields {
  return eachField(local, remote, [], field => rebaseDeep(base[field], local[field], remote[field]))
}

function isRecord(value: unknown): value is Fields {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** An object of the fields either side holds, each as `merge` gives it, and absent where it gives none. */
function eachField<T extends object>(local: T, remote: T, skip: readonly (keyof T)[], merge: <K extends keyof T>(field: K) => T[K] | undefined): T {
  const fields = [...new Set([...Object.keys(remote), ...Object.keys(local)])] as (keyof T)[]
  return Object.fromEntries(
    fields
      .filter(field => !skip.includes(field))
      .map(field => [field, merge(field)] as const)
      .filter(([, value]) => value !== undefined),
  ) as T
}

/**
 * The entries by key, in order. Entries sharing a key are told apart by which
 * of them each is, counting from the first.
 */
function keyed<T>(entries: readonly T[], key: (entry: T) => string): Map<string, T> {
  const seen = new Map<string, number>()
  const out = new Map<string, T>()
  for (const entry of entries) {
    const entryKey = key(entry)
    const nth = seen.get(entryKey) ?? 0
    seen.set(entryKey, nth + 1)
    out.set(JSON.stringify([entryKey, nth]), entry)
  }
  return out
}

function sameSequence(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((key, index) => key === b[index])
}

/** Whether the keys both hold come in another order in `now` than in `was`. */
function rearranged(was: readonly string[], now: readonly string[]): boolean {
  const before = new Set(was)
  const after = new Set(now)
  return !sameSequence(was.filter(key => after.has(key)), now.filter(key => before.has(key)))
}

/**
 * The order of a keyed collection, from each side's order of its keys. It is
 * `local`'s where `local` rearranged the keys it shares with `base`, or where
 * `remote` holds the base's keys in the base's order, so a key put in the
 * middle of `local` stays there. Otherwise it is `remote`'s. The keys only the
 * other side holds come after.
 */
export function rebaseOrder(base: readonly string[], local: readonly string[], remote: readonly string[]): string[] {
  const [first, rest] = rearranged(base, local) || sameSequence(remote, base) ? [local, remote] : [remote, local]
  const lead = new Set(first)
  return [...first, ...rest.filter(key => !lead.has(key))]
}

/**
 * A list whose entries have a key, entry by entry: each entry `local` added,
 * edited or removed since `base` is as `local` left it, and every other entry
 * is as `remote` has it. Entries sharing a key are paired in the order they
 * come, the first with the first.
 *
 * The order is {@link rebaseOrder}'s.
 */
export function rebaseEntries<T>(base: readonly T[], local: readonly T[], remote: readonly T[], key: (entry: T) => string): T[] {
  const was = keyed(base, key)
  const here = keyed(local, key)
  const there = keyed(remote, key)
  return rebaseOrder([...was.keys()], [...here.keys()], [...there.keys()])
    .map(entryKey => (sameValue(here.get(entryKey), was.get(entryKey)) ? there : here).get(entryKey))
    .filter(entry => entry !== undefined)
}
