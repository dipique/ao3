import type { Tag } from './data.ts'
import type { Rule, RulePriorityDefaults } from './rules.ts'

import { TagType } from './data.ts'
import { isTagTarget, rulePriority, storedPriority } from './rules.ts'

/**
 * Tag consolidation: sets of one prime tag and the synonym tags it stands for.
 * Wherever the extension reads a work's tags, every synonym is replaced by its
 * prime before any rule sees them, so three spellings of one idea count as one
 * tag. Nothing stored changes: consolidation is worked out from the current
 * setting each time tags are read.
 */

/** One prime tag and the synonyms it replaces. */
export interface TagSet {
  prime: string
  synonyms: string[]
}

/** The setting: whether consolidation runs, and its sets. A set is identified by its index. */
export interface TagConsolidation {
  enabled: boolean
  sets: TagSet[]
}

/** A tag after consolidation. A prime carries the work's own tags it stands for. */
export interface ConsolidatedTag extends Tag {
  href?: string
  /** The work's own tags this prime stands for, the prime itself included when the work has it. */
  originals?: string[]
}

/** The setting turned into lookups, keyed by {@link tagNameKey}. */
export interface ConsolidationIndex {
  /** Each prime's spelling, by its key. */
  primes: Map<string, string>
  /** Each synonym's primes, spelled as their sets spell them, in set order. */
  primesOf: Map<string, string[]>
  /** Each prime's synonyms, spelled as the set spells them. */
  synonymsOf: Map<string, string[]>
}

/** How a tag name compares: trimmed, ignoring case. */
export function tagNameKey(name: string): string {
  return name.trim().toLowerCase()
}

/** Rating and category tags are AO3's fixed values, drawn as symbols, and never consolidated. */
function isFixedTag(tag: Tag): boolean {
  return tag.type === TagType.Rating || tag.type === TagType.Category
}

/**
 * The lookups for `setting`, or null when it is off or holds no usable set, so
 * a caller can skip consolidation entirely. Blank names are ignored, and a tag
 * that is a prime anywhere is never a synonym: the setting is validated when it
 * is saved ({@link validateSets}), but a synced copy is read as it comes.
 */
export function consolidationIndex(setting: TagConsolidation | undefined): ConsolidationIndex | null {
  if (!setting?.enabled)
    return null
  const primes = new Map<string, string>()
  for (const { prime } of setting.sets) {
    const key = tagNameKey(prime)
    if (key && !primes.has(key))
      primes.set(key, prime.trim())
  }

  const primesOf = new Map<string, string[]>()
  const synonymsOf = new Map<string, string[]>()
  for (const { prime, synonyms } of setting.sets) {
    const primeKey = tagNameKey(prime)
    if (!primeKey)
      continue
    for (const synonym of synonyms) {
      const key = tagNameKey(synonym)
      if (!key || primes.has(key))
        continue
      const ofSynonym = primesOf.get(key) ?? []
      if (ofSynonym.some(p => tagNameKey(p) === primeKey))
        continue
      ofSynonym.push(primes.get(primeKey)!)
      primesOf.set(key, ofSynonym)
      synonymsOf.set(primeKey, [...synonymsOf.get(primeKey) ?? [], synonym.trim()])
    }
  }
  return primesOf.size > 0 ? { primes, primesOf, synonymsOf } : null
}

const indexes = new WeakMap<object, ConsolidationIndex | null>()

/** {@link consolidationIndex} for an options object, built once per object. */
export function consolidationIndexFor(options: { tagConsolidation?: TagConsolidation }): ConsolidationIndex | null {
  if (indexes.has(options))
    return indexes.get(options)!
  const index = consolidationIndex(options.tagConsolidation)
  indexes.set(options, index)
  return index
}

/**
 * A work's tags, in AO3's order, with every synonym replaced by its primes.
 *
 * A prime the work carries keeps its own place and type; one it doesn't takes
 * the place and type of the work's first synonym of it, which decides the typed
 * rules it meets and the facet group it lands in. A synonym of several primes
 * becomes each of them. Each prime appears once, carrying in `originals` the
 * work's tags it stands for. A prime is never a synonym, so consolidating the
 * result again changes nothing.
 */
export function consolidateTags<T extends Tag>(tags: readonly T[], index: ConsolidationIndex | null): (T | ConsolidatedTag)[] {
  if (!index)
    return [...tags]

  const originals = new Map<string, string[]>()
  const anchors = new Map<string, { at: number, own: boolean }>()
  const addOriginal = (primeKey: string, name: string) => {
    const list = originals.get(primeKey) ?? []
    if (!list.some(o => tagNameKey(o) === tagNameKey(name)))
      list.push(name)
    originals.set(primeKey, list)
  }

  tags.forEach((tag, at) => {
    if (isFixedTag(tag))
      return
    const key = tagNameKey(tag.name)
    if (index.primes.has(key)) {
      for (const name of (tag as ConsolidatedTag).originals ?? [tag.name])
        addOriginal(key, name)
      if (!anchors.get(key)?.own)
        anchors.set(key, { at, own: true })
      return
    }
    for (const prime of index.primesOf.get(key) ?? []) {
      const primeKey = tagNameKey(prime)
      addOriginal(primeKey, tag.name)
      if (!anchors.has(primeKey))
        anchors.set(primeKey, { at, own: false })
    }
  })

  const out: (T | ConsolidatedTag)[] = []
  tags.forEach((tag, at) => {
    if (isFixedTag(tag)) {
      out.push(tag)
      return
    }
    const key = tagNameKey(tag.name)
    if (index.primes.has(key)) {
      if (anchors.get(key)!.at === at)
        out.push({ ...tag, originals: originals.get(key)! })
      return
    }
    const primes = index.primesOf.get(key)
    if (!primes) {
      out.push(tag)
      return
    }
    for (const prime of primes) {
      const primeKey = tagNameKey(prime)
      const anchor = anchors.get(primeKey)!
      if (anchor.at === at && !anchor.own)
        out.push({ name: prime, ...tag.type !== undefined ? { type: tag.type } : {}, originals: originals.get(primeKey)! })
    }
  })
  return out
}

/** A blurb with its tags consolidated, for matching rules against; the blurb itself when there's no index. */
export function withConsolidatedTags<B extends { tags: readonly Tag[] }>(blurb: B, index: ConsolidationIndex | null): B {
  return index ? { ...blurb, tags: consolidateTags(blurb.tags, index) } : blurb
}

/**
 * The names to hand AO3 for a tag: a prime and every synonym of it, since AO3
 * knows nothing of the sets; any other tag alone.
 */
export function archiveNamesFor(name: string, index: ConsolidationIndex | null): string[] {
  const synonyms = index?.synonymsOf.get(tagNameKey(name))
  return synonyms ? [name, ...synonyms] : [name]
}

/** The hover text naming the tags a prime replaced, or null when it replaced none. */
export function originalTagsHover(prime: string, originals: readonly string[] | undefined): string | null {
  if (!originals || originals.every(name => tagNameKey(name) === tagNameKey(prime)))
    return null
  return `Original tag(s): ${originals.join(', ')}`
}

/** Why a set can't be saved, as the edit dialog shows it. */
export const SET_PROBLEMS = {
  primeBlank: 'Enter a prime tag.',
  synonymBlank: 'Synonyms can\'t be blank.',
  noSynonyms: 'Add at least one synonym.',
  synonymDuplicate: (name: string) => `"${name}" is listed twice.`,
  synonymIsOwnPrime: (name: string) => `"${name}" is the prime tag.`,
  primeDuplicate: (name: string) => `"${name}" is already a prime tag.`,
  synonymIsPrime: (name: string) => `"${name}" is a prime tag, so it can't be a synonym.`,
  primeIsSynonym: (name: string) => `"${name}" is a synonym, so it can't be a prime tag.`,
}

export interface SetProblem {
  /** The index of the set at fault. */
  set: number
  message: string
}

/** Everything wrong with `sets`, by the set at fault; empty when they can be saved. */
export function validateSets(sets: readonly TagSet[]): SetProblem[] {
  const problems: SetProblem[] = []
  const primeSets = new Map<string, number>()
  const synonymKeys = new Set<string>()
  for (const { prime, synonyms } of sets) {
    const key = tagNameKey(prime)
    if (key && !primeSets.has(key))
      primeSets.set(key, primeSets.size)
    for (const synonym of synonyms)
      synonymKeys.add(tagNameKey(synonym))
  }

  const seenPrimes = new Set<string>()
  sets.forEach(({ prime, synonyms }, set) => {
    const add = (message: string) => problems.push({ set, message })
    const primeKey = tagNameKey(prime)
    if (!primeKey) {
      add(SET_PROBLEMS.primeBlank)
    }
    else {
      if (seenPrimes.has(primeKey))
        add(SET_PROBLEMS.primeDuplicate(prime.trim()))
      seenPrimes.add(primeKey)
      if (synonymKeys.has(primeKey) && !synonyms.some(s => tagNameKey(s) === primeKey))
        add(SET_PROBLEMS.primeIsSynonym(prime.trim()))
    }
    if (synonyms.length === 0)
      add(SET_PROBLEMS.noSynonyms)
    const seen = new Set<string>()
    for (const synonym of synonyms) {
      const key = tagNameKey(synonym)
      if (!key) {
        add(SET_PROBLEMS.synonymBlank)
        continue
      }
      if (seen.has(key))
        add(SET_PROBLEMS.synonymDuplicate(synonym.trim()))
      else if (key === primeKey)
        add(SET_PROBLEMS.synonymIsOwnPrime(synonym.trim()))
      else if (primeSets.has(key))
        add(SET_PROBLEMS.synonymIsPrime(synonym.trim()))
      seen.add(key)
    }
  })
  return problems
}

/**
 * Whether `rule` is an exact rule on a tag, of any type: the only kind a
 * synonym makes useless. A Hide Tag rule is left out: AO3's own sidebar lists
 * synonyms under their own names, and the rule still hides that row.
 */
function isExactTagRule(rule: Rule): boolean {
  return rule.matcher === 'exact' && isTagTarget(rule.target) && rule.behavior !== 'hideFilter'
}

/** The indexes in `rules` of the exact tag rules on one of the set's synonyms. */
export function synonymRuleConflicts(rules: readonly Rule[], set: TagSet): number[] {
  const synonyms = new Set(set.synonyms.map(tagNameKey))
  return rules.flatMap((rule, i) => isExactTagRule(rule) && synonyms.has(tagNameKey(rule.value)) ? [i] : [])
}

/** What to do with an exact rule on a tag that is becoming a synonym. */
export type SynonymRuleFix = 'retarget' | 'delete' | 'keep'

/**
 * `rules` with each fix applied: `retarget` points the rule at `prime`,
 * keeping its target, matcher and behaviour; `delete` drops it; `keep`, or no
 * fix, leaves it. A retargeted rule that meets an exact rule on the prime with
 * the same target and behaviour merges into it, keeping the higher priority and
 * the place of the rule that was on the prime already (of two retargeted rules,
 * the first).
 */
export function planSynonymRuleFixes(rules: readonly Rule[], prime: string, fixes: ReadonlyMap<number, SynonymRuleFix>, defaults: RulePriorityDefaults): Rule[] {
  const retargeted = new Set<Rule>()
  const next = rules.flatMap((rule, i) => {
    const fix = fixes.get(i)
    if (fix === 'delete')
      return []
    if (fix !== 'retarget')
      return [rule]
    const moved = { ...rule, value: prime }
    retargeted.add(moved)
    return [moved]
  })

  const groupOf = (rule: Rule) => `${rule.target}\n${rule.behavior ?? 'hide'}`
  const survivors = new Map<string, Rule>()
  for (const rule of next) {
    if (!isExactTagRule(rule) || rule.value !== prime)
      continue
    const group = groupOf(rule)
    const current = survivors.get(group)
    if (!current || (retargeted.has(current) && !retargeted.has(rule)))
      survivors.set(group, rule)
  }

  const merged = new Map<Rule, Rule>()
  const dropped = new Set<Rule>()
  for (const [group, survivor] of survivors) {
    const members = next.filter(rule => isExactTagRule(rule) && rule.value === prime && groupOf(rule) === group)
    if (members.length < 2 || !members.some(rule => retargeted.has(rule)))
      continue
    const strongest = members.reduce((best, rule) => rulePriority(rule, defaults) > rulePriority(best, defaults) ? rule : best)
    const { priority: _old, ...rest } = survivor
    const stored = storedPriority(survivor.behavior ?? 'hide', rulePriority(strongest, defaults), defaults)
    merged.set(survivor, stored === undefined ? rest : { ...rest, priority: stored })
    for (const rule of members) {
      if (rule !== survivor)
        dropped.add(rule)
    }
  }

  return next.flatMap(rule => dropped.has(rule) ? [] : [merged.get(rule) ?? rule])
}

/** The primes an exact tag rule's value is a synonym of: the rule has no effect when there are any. */
export function synonymPrimesOf(rule: Rule, index: ConsolidationIndex | null): string[] {
  if (!index || !isExactTagRule(rule))
    return []
  return index.primesOf.get(tagNameKey(rule.value)) ?? []
}

/** The note on a rule whose tag is a synonym, naming its primes. */
export function synonymRuleNote(primes: readonly string[]): string {
  return `No effect: synonym of ${primes.map(p => `"${p}"`).join(', ')}`
}
