import type { Options } from './options.ts'
import type { TrackedList } from './trackedLists.ts'

import { rebaseDeep, rebaseEntries, rebaseValue } from './rebase.ts'
import { canonicalStringify, LOCAL_ONLY } from './syncCodec.ts'
import { replacementKey, ruleKey, trackedListKey } from './syncKeys.ts'
import { trackedKey } from './trackedLists.ts'
import { rebaseMarks } from './workMarks.ts'

/**
 * The settings a pull leaves a browser with when it holds edits it hasn't
 * sent: those edits, replayed over the incoming copy, where a pull otherwise
 * replaces them with it.
 *
 * - `base` is the synced settings this browser last agreed with, pruned as an
 *   upload prunes them: a setting it leaves out was at its default.
 * - `local` is this browser's settings now.
 * - `remote` is the incoming copy as a pull would write it: laid over this
 *   browser, so what never syncs, and what the copy's writer never knew, is
 *   already this browser's own in it.
 *
 * What this browser changed since the base keeps this browser's value, and
 * anything else takes the incoming one, at the finest grain there is: each
 * field of a setting, each entry of a list (rules, text replacements, tracked
 * lists, tag sets and word count ranges), and for work marks each work and
 * each mark's settings ({@link rebaseMarks}).
 *
 * Pure, so every case is tested headlessly.
 */
export function mergeSynced({ base, local, remote, defaults }: {
  base: Partial<Options>
  local: Options
  remote: Options
  defaults: Options
}): Options {
  const merged = { ...remote }
  const write = merged as unknown as Record<string, unknown>
  const agreed = <K extends keyof Options>(key: K): Options[K] => (key in base ? base[key]! : defaults[key])

  for (const key of Object.keys(defaults) as (keyof Options)[]) {
    if (LOCAL_ONLY.has(key))
      continue
    if (key === 'theme') {
      const chosen = rebaseValue(base.theme?.chosen ?? defaults.theme.chosen, local.theme.chosen, remote.theme.chosen)
      merged.theme = { ...remote.theme, chosen }
    }
    else if (key === 'rules') {
      merged.rules = rebaseKeyed(agreed('rules'), local.rules, remote.rules, 'filters', ruleKey)
    }
    else if (key === 'textReplacements') {
      merged.textReplacements = rebaseKeyed(agreed('textReplacements'), local.textReplacements, remote.textReplacements, 'rules', replacementKey)
    }
    else if (key === 'trackedLists') {
      const tracked = rebaseKeyed(agreed('trackedLists'), local.trackedLists, remote.trackedLists, 'lists', trackedListKey)
      merged.trackedLists = { ...tracked, lists: withoutTwins(tracked.lists, agreed('trackedLists').lists ?? [], remote.trackedLists.lists ?? []) }
    }
    // Nothing names a tag set or a word count range, so each is the entry it
    // reads as: one edited is one removed and another added.
    else if (key === 'tagSets') {
      merged.tagSets = rebaseKeyed(agreed('tagSets'), local.tagSets, remote.tagSets, 'sets', canonicalStringify)
    }
    else if (key === 'wordCountToolbar') {
      merged.wordCountToolbar = rebaseKeyed(agreed('wordCountToolbar'), local.wordCountToolbar, remote.wordCountToolbar, 'ranges', canonicalStringify)
    }
    else if (key === 'workMarks') {
      merged.workMarks = rebaseMarks(agreed('workMarks'), local.workMarks, remote.workMarks)
    }
    else {
      write[key] = rebaseDeep(agreed(key), local[key], remote[key])
    }
  }
  return merged
}

/** A setting that holds one list among its fields: the list entry by entry, by `key`, and its other fields one by one. */
function rebaseKeyed<O extends object, F extends keyof O, E>(
  base: O,
  local: O,
  remote: O,
  field: F & { [K in keyof O]: O[K] extends E[] ? K : never }[keyof O],
  key: (entry: E) => string,
): O {
  const entries = (side: O): E[] => (side[field] as E[] | undefined) ?? []
  const rest = (side: O): Partial<O> => ({ ...side, [field]: undefined })
  return { ...rebaseDeep(rest(base), rest(local), rest(remote)), [field]: rebaseEntries(entries(base), entries(local), entries(remote), key) } as O
}

/**
 * The merged tracked lists, less each one this browser started tracking since
 * the base whose search the incoming copy tracks too. Two browsers that track
 * one search before they sync give it an id each; kept as two lists, they
 * would be the twins that tracking refuses to make.
 */
function withoutTwins(lists: TrackedList[], base: readonly TrackedList[], remote: readonly TrackedList[]): TrackedList[] {
  const known = new Set([...base, ...remote].map(trackedListKey))
  const mine = (entry: TrackedList): boolean => !known.has(trackedListKey(entry))
  const searches = new Set(lists.filter(entry => !mine(entry)).map(trackedKey))
  searches.delete(null)
  return lists.filter(entry => !mine(entry) || !searches.has(trackedKey(entry)))
}
