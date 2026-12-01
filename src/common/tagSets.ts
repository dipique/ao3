import type { Tag } from './data.ts'
import type { Rule, RulePriorityDefaults } from './rules.ts'

import { TagType } from './data.ts'
import { isTagTarget, rulePriority, storedPriority } from './rules.ts'

/**
 * Tag sets: each set has input tags, output tags and an action. Wherever the
 * extension reads a work's tags, every set is applied before any rule sees
 * them, so a set can merge spellings of one idea, drop tags another tag makes
 * redundant, split a tag into its parts, or add a tag that only a combination
 * of tags implies. Nothing stored changes: the result is worked out from the
 * current setting each time tags are read.
 *
 * What an action does is data in {@link TAG_SET_ACTIONS}, read by one engine
 * ({@link applyTagSets}), so a new action is a new row rather than new code.
 */

export type TagSetAction = 'consolidate' | 'deduplicate' | 'deconstruct' | 'combine' | 'transform'

/** An output tag. Without a type of its own it takes the type of the tag it stands in for. */
export interface TagSetOutput {
  name: string
  type?: TagType
}

export interface TagSet {
  action: TagSetAction
  inputs: string[]
  outputs: TagSetOutput[]
}

/** The setting: whether tag sets apply, and the sets. A set is identified by its index. */
export interface TagSets {
  enabled: boolean
  sets: TagSet[]
}

/** How one of an action's two lists behaves. */
export interface TagListConfig {
  /** The edit dialog's heading for the list. */
  displayName: string
  /** One entry, lowercase, as messages name it. */
  itemName: string
  allowMultiple: boolean
  /**
   * Which of the list's tags must be on the work for the set to fire: at least
   * one, all, or none. Absent, the list doesn't decide whether the set fires.
   */
  triggerIfPresent?: 'none' | 'all' | 'atLeastOne'
  /** Which lists of other sets may not hold this list's tags. */
  preventIfOnOtherSets?: 'inputs' | 'outputs' | 'both'
  /** Whether each tag may be given a type of its own. Output lists only. */
  allowTagTypeMixing?: boolean
}

export interface TagSetActionConfig {
  label: string
  description: string
  inputs: TagListConfig
  outputs: TagListConfig
  /** Whether the inputs on the work are removed when the set fires. */
  removeInputs: boolean
  /** Whether the outputs are added when the set fires. */
  addOutputs: boolean
  /**
   * What excluding one of the set's outputs on AO3 sends: the output with
   * every input (when any one input alone produces it), or the output alone.
   */
  sidebarExclusion: 'withInputs' | 'alone'
  /** Whether saving the set offers to move exact rules off its inputs. Absent means `'none'`. */
  ruleRetargetBehavior?: 'none' | 'standard'
}

const SYNONYMS: TagListConfig = { displayName: 'Synonyms', itemName: 'synonym', allowMultiple: true, triggerIfPresent: 'atLeastOne', preventIfOnOtherSets: 'outputs' }
const PRIME: TagListConfig = { displayName: 'Prime tag', itemName: 'prime tag', allowMultiple: false, preventIfOnOtherSets: 'inputs' }
const ALL_OF: TagListConfig = { displayName: 'Tags', itemName: 'tag', allowMultiple: true, triggerIfPresent: 'all', preventIfOnOtherSets: 'outputs' }
const typedOutputs = (displayName: string, itemName: string): TagListConfig =>
  ({ displayName, itemName, allowMultiple: true, preventIfOnOtherSets: 'inputs', allowTagTypeMixing: true })

export const TAG_SET_ACTIONS: Readonly<Record<TagSetAction, TagSetActionConfig>> = {
  consolidate: {
    label: 'Consolidate',
    description: 'If a work has any of the synonyms, show the prime tag in their place.',
    inputs: SYNONYMS,
    outputs: PRIME,
    removeInputs: true,
    addOutputs: true,
    sidebarExclusion: 'withInputs',
    ruleRetargetBehavior: 'standard',
  },
  deduplicate: {
    label: 'De-duplicate',
    description: 'If a work has the prime tag, hide its synonyms.',
    inputs: SYNONYMS,
    outputs: { ...PRIME, triggerIfPresent: 'all' },
    removeInputs: true,
    addOutputs: false,
    sidebarExclusion: 'alone',
    ruleRetargetBehavior: 'none',
  },
  deconstruct: {
    label: 'Deconstruct',
    description: 'If a work has the tag, show its component tags in its place.',
    inputs: { displayName: 'Tag', itemName: 'tag', allowMultiple: false, triggerIfPresent: 'atLeastOne', preventIfOnOtherSets: 'outputs' },
    outputs: typedOutputs('Component tags', 'component tag'),
    removeInputs: true,
    addOutputs: true,
    sidebarExclusion: 'withInputs',
    ruleRetargetBehavior: 'none',
  },
  combine: {
    label: 'Combine',
    description: 'If a work has all of the tags, show the combined tags in their place.',
    inputs: ALL_OF,
    outputs: typedOutputs('Combined tags', 'combined tag'),
    removeInputs: true,
    addOutputs: true,
    sidebarExclusion: 'alone',
    ruleRetargetBehavior: 'none',
  },
  transform: {
    label: 'Transform',
    description: 'If a work has all of the tags, add the added tags as well.',
    inputs: ALL_OF,
    outputs: typedOutputs('Added tags', 'added tag'),
    removeInputs: false,
    addOutputs: true,
    sidebarExclusion: 'alone',
    ruleRetargetBehavior: 'none',
  },
}

/** A tag after the sets are applied. A tag a set added or kept carries where it came from. */
export interface TagSetTag extends Tag {
  href?: string
  /** The work's own tags this one replaced, itself included when the work carries it. */
  originals?: string[]
  /** The tags that added this one and stay on the work. */
  addedFor?: string[]
}

interface IndexedTag {
  key: string
  name: string
}

interface IndexedOutput extends IndexedTag {
  type?: TagType
}

interface IndexedSet {
  config: TagSetActionConfig
  inputs: IndexedTag[]
  outputs: IndexedOutput[]
}

/** The setting turned into lookups, keyed by {@link tagNameKey}. */
export interface TagSetIndex {
  sets: IndexedSet[]
  /** For each output, the inputs that alone produce it, for sets whose action sends them to AO3 with it. */
  producersOf: Map<string, string[]>
  /**
   * For each input, the outputs of sets that remove it whenever it's on a work.
   * A tag that is also an output of a set isn't listed: when that set fires, it stays.
   */
  alwaysReplaced: Map<string, string[]>
}

/** How a tag name compares: trimmed, ignoring case. */
export function tagNameKey(name: string): string {
  return name.trim().toLowerCase()
}

/** The types an output may be given of its own: AO3's fixed values aren't among them. */
export const OUTPUT_TYPES: readonly TagType[] = [TagType.Fandom, TagType.Relationship, TagType.Character, TagType.Freeform]

/** An action's row, or undefined for a name the table doesn't hold, inherited names such as `toString` included. */
function actionConfig(actions: Readonly<Record<string, TagSetActionConfig>>, action: string): TagSetActionConfig | undefined {
  return Object.hasOwn(actions, action) ? actions[action] : undefined
}

/** Rating and category tags are AO3's fixed values, drawn as symbols, and never touched. */
function isFixedTag(tag: Tag): boolean {
  return tag.type === TagType.Rating || tag.type === TagType.Category
}

/** A tag an earlier pass of {@link applyTagSets} produced. */
function isProduced(tag: Tag): boolean {
  return (tag as TagSetTag).originals !== undefined || (tag as TagSetTag).addedFor !== undefined
}

function indexTags<T extends { name: string }>(entries: readonly T[]): (T & IndexedTag)[] {
  const seen = new Set<string>()
  const out: (T & IndexedTag)[] = []
  for (const entry of entries) {
    const key = tagNameKey(entry.name)
    if (!key || seen.has(key))
      continue
    seen.add(key)
    out.push({ ...entry, key, name: entry.name.trim() })
  }
  return out
}

function pushUnique(map: Map<string, string[]>, key: string, names: readonly string[]): void {
  const list = map.get(key) ?? []
  for (const name of names) {
    if (!list.some(n => tagNameKey(n) === tagNameKey(name)))
      list.push(name)
  }
  map.set(key, list)
}

/** Whether a set removes an input whenever that input is on a work, whatever else is. */
function alwaysRemovesInputs(set: IndexedSet): boolean {
  const { config, inputs } = set
  if (!config.removeInputs || config.outputs.triggerIfPresent)
    return false
  return config.inputs.triggerIfPresent === 'atLeastOne' || (config.inputs.triggerIfPresent === 'all' && inputs.length === 1)
}

/**
 * The lookups for `setting`, or null when it is off or holds no usable set, so
 * a caller can skip the sets entirely. Blank and repeated names are ignored, and
 * a set with an unknown action or an empty list is skipped: the setting is
 * validated when it is saved ({@link validateSets}), but a synced copy is read
 * as it comes.
 */
export function tagSetIndex(setting: TagSets | undefined, actions: Readonly<Record<string, TagSetActionConfig>> = TAG_SET_ACTIONS): TagSetIndex | null {
  if (!setting?.enabled)
    return null
  const sets: IndexedSet[] = []
  for (const set of setting.sets) {
    const config = actionConfig(actions, set.action)
    if (!config)
      continue
    const inputs = indexTags(set.inputs.map(name => ({ name })))
    const outputs = indexTags(set.outputs).map(({ type, ...output }) =>
      type !== undefined && config.outputs.allowTagTypeMixing && OUTPUT_TYPES.includes(type) ? { ...output, type } : output)
    if (inputs.length > 0 && outputs.length > 0)
      sets.push({ config, inputs, outputs })
  }
  if (sets.length === 0)
    return null
  const anyOutput = new Set(sets.flatMap(set => set.outputs.map(o => o.key)))

  const producersOf = new Map<string, string[]>()
  const alwaysReplaced = new Map<string, string[]>()
  for (const set of sets) {
    if (set.config.sidebarExclusion === 'withInputs') {
      for (const output of set.outputs)
        pushUnique(producersOf, output.key, set.inputs.map(i => i.name))
    }
    if (alwaysRemovesInputs(set)) {
      for (const input of set.inputs.filter(i => !anyOutput.has(i.key)))
        pushUnique(alwaysReplaced, input.key, set.outputs.map(o => o.name))
    }
  }
  return { sets, producersOf, alwaysReplaced }
}

const indexes = new WeakMap<object, TagSetIndex | null>()

/** {@link tagSetIndex} for an options object, built once per object. */
export function tagSetIndexFor(options: { tagSets?: TagSets }): TagSetIndex | null {
  if (indexes.has(options))
    return indexes.get(options)!
  const index = tagSetIndex(options.tagSets)
  indexes.set(options, index)
  return index
}

/**
 * Whether a list's trigger holds. `present` holds the tags that can fire a set;
 * `onWork` holds every tag the work shows, those an earlier pass added included,
 * so that `none` reads a second pass the way it read the first.
 */
function listFires(list: TagListConfig, tags: readonly IndexedTag[], present: ReadonlyMap<string, number>, onWork: ReadonlySet<string>): boolean {
  switch (list.triggerIfPresent) {
    case undefined: return true
    case 'none': return !tags.some(t => onWork.has(t.key))
    case 'all': return tags.every(t => present.has(t.key))
    case 'atLeastOne': return tags.some(t => present.has(t.key))
  }
}

/** AO3's order of tag groups, for placing a tag of a type the work may not have yet. */
const GROUP_ORDER: readonly TagType[] = [TagType.Fandom, TagType.ArchiveWarning, TagType.Relationship, TagType.Character, TagType.Freeform]

/** Where an output a set adds goes, and what it records, gathered over every set that adds it. */
interface Addition {
  /** As the first set that adds it spells it. */
  name: string
  /** The type it was given, when the set gave it one. */
  ownType?: TagType
  /** Where in the work's tags its anchor is: the first input that fired the set, or -1 when none did. */
  anchor: number
}

/**
 * A work's tags, in AO3's order, with every tag set applied.
 *
 * Every set is checked against the work's own tags in one pass, so a tag one
 * set adds never fires another. A set fires when each of its lists' triggers
 * holds; then it removes the inputs on the work and adds its outputs, as its
 * action says. A tag that one set removes and another adds stays in its own
 * place.
 *
 * Where an added tag goes:
 * - one the work already carries keeps its own place and type;
 * - one with no type of its own goes after the first input that fired the set,
 *   with that input's type;
 * - one with its own type goes after the last tag of that type, or where AO3
 *   starts that type's group when the work has none;
 * - one several sets add appears once, in the earliest of their places.
 *
 * Each added or kept output carries `originals` (the work's tags it replaced,
 * itself included when the work carries it) and `addedFor` (tags that added it
 * and stay). A tag carrying either is passed through untouched and fires
 * nothing, so applying the sets again to the result changes nothing. Rating and
 * category tags are left alone.
 */
export function applyTagSets<T extends Tag>(tags: readonly T[], index: TagSetIndex | null): (T | TagSetTag)[] {
  if (!index)
    return [...tags]

  const present = new Map<string, number>()
  tags.forEach((tag, at) => {
    const key = tagNameKey(tag.name)
    if (!isFixedTag(tag) && !isProduced(tag) && !present.has(key))
      present.set(key, at)
  })
  const produced = new Set(tags.filter(isProduced).map(tag => tagNameKey(tag.name)))
  const onWork = new Set(tags.filter(tag => !isFixedTag(tag)).map(tag => tagNameKey(tag.name)))

  const removed = new Set<string>()
  const kept = new Set<string>()
  const originals = new Map<string, Set<number>>()
  const addedFor = new Map<string, Set<number>>()
  const additions = new Map<string, Addition>()
  const record = (into: Map<string, Set<number>>, key: string, at: readonly number[]) => {
    const list = into.get(key) ?? new Set<number>()
    at.forEach(a => list.add(a))
    into.set(key, list)
  }

  for (const set of index.sets) {
    const { config } = set
    if (!listFires(config.inputs, set.inputs, present, onWork) || !listFires(config.outputs, set.outputs, present, onWork))
      continue
    const fired = set.inputs.map(i => present.get(i.key)).filter((at): at is number => at !== undefined).sort((a, b) => a - b)
    if (config.removeInputs)
      fired.forEach(at => removed.add(tagNameKey(tags[at]!.name)))
    for (const output of set.outputs) {
      const own = present.get(output.key)
      if (!config.addOutputs && own === undefined)
        continue
      kept.add(output.key)
      if (config.removeInputs)
        record(originals, output.key, own === undefined ? fired : [...fired, own])
      else
        record(addedFor, output.key, fired)
      if (!config.addOutputs || own !== undefined || produced.has(output.key))
        continue
      const anchor = fired[0] ?? -1
      const current = additions.get(output.key)
      if (!current || (anchor !== -1 && (current.anchor === -1 || anchor < current.anchor)))
        additions.set(output.key, { name: current?.name ?? output.name, ownType: output.type, anchor })
    }
  }

  const stays = (at: number) => {
    const key = tagNameKey(tags[at]!.name)
    return !removed.has(key) || kept.has(key)
  }
  const names = (at: Iterable<number> | undefined) => [...at ?? []].sort((a, b) => a - b).map(i => tags[i]!.name)
  /**
   * A tag a set added or kept, with where it came from. `addedFor` names only
   * tags still on the work; a tag with nothing left to name still carries it,
   * empty, so a later pass knows the tag isn't the work's own.
   */
  const withData = <X extends Tag>(tag: X, key: string): X | TagSetTag => {
    const from = names(originals.get(key))
    const added = names([...addedFor.get(key) ?? []].filter(stays))
    return { ...tag, ...from.length > 0 ? { originals: from } : {}, ...added.length > 0 || from.length === 0 ? { addedFor: added } : {} }
  }

  const out: (T | TagSetTag)[] = []
  const emitted = new Set<string>()
  tags.forEach((tag, at) => {
    const key = tagNameKey(tag.name)
    if (isFixedTag(tag) || isProduced(tag)) {
      out.push(tag)
    }
    else if (!removed.has(key) || kept.has(key)) {
      const touched = originals.has(key) || addedFor.has(key)
      if (!touched)
        out.push(tag)
      else if (!emitted.has(key))
        out.push(withData(tag, key))
      emitted.add(key)
    }
    for (const [outKey, addition] of additions) {
      if (addition.anchor === at && addition.ownType === undefined) {
        const type = tag.type
        out.push(withData({ name: addition.name, ...type !== undefined ? { type } : {} }, outKey))
      }
    }
  })

  for (const [outKey, addition] of additions) {
    const type = addition.ownType
    if (type === undefined) {
      if (addition.anchor === -1)
        out.push(withData({ name: addition.name }, outKey))
      continue
    }
    const added = withData({ name: addition.name, type }, outKey)
    const last = out.findLastIndex(tag => tag.type === type)
    if (last !== -1) {
      out.splice(last + 1, 0, added)
      continue
    }
    const rank = GROUP_ORDER.indexOf(type)
    const next = out.findIndex(tag => tag.type !== undefined && GROUP_ORDER.indexOf(tag.type) > rank)
    out.splice(next === -1 ? out.length : next, 0, added)
  }
  return out
}

/** A blurb with the tag sets applied to its tags, for matching rules against; the blurb itself when there's no index. */
export function withTagSets<B extends { tags: readonly Tag[] }>(blurb: B, index: TagSetIndex | null): B {
  return index ? { ...blurb, tags: applyTagSets(blurb.tags, index) } : blurb
}

/** The hover text naming where an added or kept tag came from, or null when there's nothing to say. */
export function tagSetHover(tag: TagSetTag): string | null {
  const lines: string[] = []
  if (tag.originals?.some(name => tagNameKey(name) !== tagNameKey(tag.name)))
    lines.push(`Original tag(s): ${tag.originals.join(', ')}`)
  if (tag.addedFor?.length)
    lines.push(`Added for: ${tag.addedFor.join(', ')}`)
  return lines.length > 0 ? lines.join('\n') : null
}

/** The shape tag sets were stored in when every set consolidated: one prime and its synonyms. */
interface LegacyTagConsolidation {
  enabled?: unknown
  sets?: unknown
}

/**
 * The stored `tagSets` for a stored legacy `tagConsolidation`, whose every set
 * becomes a Consolidate set. Takes the raw stored values. Returns null when
 * there's no `tagConsolidation` left to remove, which makes a second run over
 * the result a no-op, and `{}` when `tagSets` is stored already, which wins.
 * The caller removes `tagConsolidation` whenever the result isn't null.
 */
export function planTagSetMigration(stored: { tagConsolidation?: unknown, tagSets?: unknown }): { tagSets?: TagSets } | null {
  if (stored.tagConsolidation === undefined)
    return null
  if (stored.tagSets !== undefined)
    return {}
  const legacy = (stored.tagConsolidation ?? {}) as LegacyTagConsolidation
  const sets = Array.isArray(legacy.sets) ? legacy.sets : []
  return {
    tagSets: {
      enabled: legacy.enabled === true,
      sets: sets.flatMap((set: { prime?: unknown, synonyms?: unknown } | null): TagSet[] => set && typeof set === 'object'
        ? [{
            action: 'consolidate',
            inputs: Array.isArray(set.synonyms) ? set.synonyms.filter((s): s is string => typeof s === 'string') : [],
            outputs: [{ name: typeof set.prime === 'string' ? set.prime : '' }],
          }]
        : []),
    },
  }
}

/**
 * Options an older build wrote, about to be written over the current ones (an
 * imported file, a restored backup), with a legacy `tagConsolidation` turned
 * into the `tagSets` it stands for. Written as they came, the current sets
 * would stay and the migration would drop the legacy value. `key` gives an
 * option's key in `values`. Returns `values` itself when there's nothing to
 * convert.
 */
export function withLegacyTagSetsConverted<V extends Record<string, unknown>>(values: V, key: (name: string) => string = name => name): V {
  const legacyKey = key('tagConsolidation')
  const currentKey = key('tagSets')
  const plan = planTagSetMigration({ tagConsolidation: values[legacyKey], tagSets: values[currentKey] })
  if (!plan)
    return values
  const { [legacyKey]: _legacy, ...rest } = values
  return (plan.tagSets ? { ...rest, [currentKey]: plan.tagSets } : rest) as V
}

/** The names to hand AO3 for a tag: the tag, and the inputs of every set that sends them with it. */
export function archiveNamesFor(name: string, index: TagSetIndex | null): string[] {
  const inputs = index?.producersOf.get(tagNameKey(name))
  return inputs ? [name, ...inputs] : [name]
}

/**
 * Whether `rule` is an exact rule on a tag, of any type: the only kind a set
 * that removes its tag leaves with nothing to match. A Hide Tag rule is left
 * out: AO3's own sidebar lists the tag under its own name, and the rule still
 * hides that row.
 */
export function isExactTagRule(rule: Rule): boolean {
  return rule.matcher === 'exact' && isTagTarget(rule.target) && rule.behavior !== 'hideFilter'
}

/** The tags that always replace an exact tag rule's tag: the rule has no effect when there are any. */
export function alwaysReplacedBy(rule: Rule, index: TagSetIndex | null): string[] {
  if (!index || !isExactTagRule(rule))
    return []
  return index.alwaysReplaced.get(tagNameKey(rule.value)) ?? []
}

/** The note on a rule whose tag a set always replaces, naming what replaces it. */
export function replacedRuleNote(outputs: readonly string[]): string {
  return `No effect: always replaced by ${outputs.map(o => `"${o}"`).join(', ')}`
}

/** Whether saving a set with this action offers to move exact rules off its inputs. */
export function retargetsRules(action: string): boolean {
  return actionConfig(TAG_SET_ACTIONS, action)?.ruleRetargetBehavior === 'standard'
}

/**
 * The indexes in `rules` of the exact tag rules on the set's inputs, when its
 * action offers to move them on save; otherwise none.
 */
export function retargetConflicts(rules: readonly Rule[], set: TagSet): number[] {
  if (!retargetsRules(set.action))
    return []
  const inputs = new Set(set.inputs.map(tagNameKey))
  return rules.flatMap((rule, i) => isExactTagRule(rule) && inputs.has(tagNameKey(rule.value)) ? [i] : [])
}

/** What to do with an exact rule on a tag a set is starting to replace. */
export type SynonymRuleFix = 'retarget' | 'delete' | 'keep'

/**
 * `rules` with each fix applied: `retarget` points the rule at `target`,
 * keeping its target, matcher and behaviour; `delete` drops it; `keep`, or no
 * fix, leaves it. A retargeted rule that meets an exact rule on `target` with
 * the same rule target and behaviour merges into it, keeping the higher
 * priority and the place of the rule that was there already (of two
 * retargeted rules, the first).
 */
export function planSynonymRuleFixes(rules: readonly Rule[], target: string, fixes: ReadonlyMap<number, SynonymRuleFix>, defaults: RulePriorityDefaults): Rule[] {
  const retargeted = new Set<Rule>()
  const next = rules.flatMap((rule, i) => {
    const fix = fixes.get(i)
    if (fix === 'delete')
      return []
    if (fix !== 'retarget')
      return [rule]
    const moved = { ...rule, value: target }
    retargeted.add(moved)
    return [moved]
  })

  const groupOf = (rule: Rule) => `${rule.target}\n${rule.behavior ?? 'hide'}`
  const survivors = new Map<string, Rule>()
  for (const rule of next) {
    if (!isExactTagRule(rule) || rule.value !== target)
      continue
    const group = groupOf(rule)
    const current = survivors.get(group)
    if (!current || (retargeted.has(current) && !retargeted.has(rule)))
      survivors.set(group, rule)
  }

  const merged = new Map<Rule, Rule>()
  const dropped = new Set<Rule>()
  for (const [group, survivor] of survivors) {
    const members = next.filter(rule => isExactTagRule(rule) && rule.value === target && groupOf(rule) === group)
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

const withArticle = (noun: string) => `${/^[aeiou]/i.test(noun) ? 'an' : 'a'} ${noun}`

/** Why a set can't be saved, as the edit dialog shows it. */
export const SET_PROBLEMS = {
  empty: (list: TagListConfig) => list.allowMultiple ? `Add at least one ${list.itemName}.` : `Enter ${withArticle(list.itemName)}.`,
  blank: (list: TagListConfig) => `${list.displayName} can't be blank.`,
  tooMany: (list: TagListConfig) => `Only one ${list.itemName} is allowed.`,
  duplicate: (name: string) => `"${name}" is listed twice.`,
  inBothLists: (name: string) => `"${name}" can't be both an input and an output of one set.`,
  onOtherSet: (name: string, list: TagListConfig) => `"${name}" is already ${withArticle(list.itemName)} in another set.`,
  typeNotAllowed: (name: string, action: TagSetActionConfig) => `"${name}" can't have a type of its own in a ${action.label} set.`,
  badType: (name: string) => `"${name}" can't be given that type.`,
  duplicateSet: 'Another set is the same as this one.',
  unknownAction: 'Choose an action.',
}

export interface SetProblem {
  /** The index of the set at fault. */
  set: number
  message: string
}

/** A list's non-blank names by key, the first spelling of each. */
function listKeys(names: readonly string[]): Map<string, string> {
  const keys = new Map<string, string>()
  for (const name of names) {
    const key = tagNameKey(name)
    if (key && !keys.has(key))
      keys.set(key, name.trim())
  }
  return keys
}

/** What's wrong with one list on its own. */
function listProblems(list: TagListConfig, names: readonly string[]): string[] {
  const problems: string[] = []
  const filled = names.filter(name => tagNameKey(name))
  if (list.allowMultiple) {
    if (names.length === 0)
      problems.push(SET_PROBLEMS.empty(list))
    else if (filled.length < names.length)
      problems.push(SET_PROBLEMS.blank(list))
  }
  else if (filled.length === 0) {
    problems.push(SET_PROBLEMS.empty(list))
  }
  else if (filled.length > 1) {
    problems.push(SET_PROBLEMS.tooMany(list))
  }
  const seen = new Set<string>()
  for (const name of filled) {
    const key = tagNameKey(name)
    if (seen.has(key))
      problems.push(SET_PROBLEMS.duplicate(name.trim()))
    seen.add(key)
  }
  return problems
}

/** Whether `prevent` forbids a tag on the `side` list of another set. */
function forbids(prevent: TagListConfig['preventIfOnOtherSets'], side: 'inputs' | 'outputs'): boolean {
  return prevent === 'both' || prevent === side
}

/**
 * Everything wrong with `sets`, by the set at fault; empty when they can be
 * saved. A clash between two sets is reported on each set whose list forbids it.
 */
export function validateSets(sets: readonly TagSet[], actions: Readonly<Record<string, TagSetActionConfig>> = TAG_SET_ACTIONS): SetProblem[] {
  const keyed = sets.map(set => ({
    config: actionConfig(actions, set.action),
    inputs: listKeys(set.inputs),
    outputs: listKeys(set.outputs.map(o => o.name)),
  }))
  const signature = (at: number) => {
    const { inputs, outputs } = keyed[at]!
    return JSON.stringify([sets[at]!.action, [...inputs.keys()].sort(), [...outputs.keys()].sort()])
  }

  const problems: SetProblem[] = []
  sets.forEach((set, at) => {
    const own = new Set<string>()
    const add = (message: string) => {
      if (!own.has(message))
        problems.push({ set: at, message })
      own.add(message)
    }
    const { config, inputs, outputs } = keyed[at]!
    if (!config) {
      add(SET_PROBLEMS.unknownAction)
      return
    }

    listProblems(config.inputs, set.inputs).forEach(add)
    listProblems(config.outputs, set.outputs.map(o => o.name)).forEach(add)
    for (const [key, name] of outputs) {
      if (inputs.has(key))
        add(SET_PROBLEMS.inBothLists(name))
    }
    for (const output of set.outputs) {
      if (output.type === undefined || !tagNameKey(output.name))
        continue
      if (!config.outputs.allowTagTypeMixing)
        add(SET_PROBLEMS.typeNotAllowed(output.name.trim(), config))
      else if (!OUTPUT_TYPES.includes(output.type))
        add(SET_PROBLEMS.badType(output.name.trim()))
    }

    for (const [side, list] of [['inputs', config.inputs], ['outputs', config.outputs]] as const) {
      const prevent = list.preventIfOnOtherSets
      if (!prevent)
        continue
      for (const [key, name] of keyed[at]![side]) {
        keyed.forEach((other, i) => {
          if (i === at || !other.config)
            return
          if (forbids(prevent, 'outputs') && other.outputs.has(key))
            add(SET_PROBLEMS.onOtherSet(name, other.config.outputs))
          if (forbids(prevent, 'inputs') && other.inputs.has(key))
            add(SET_PROBLEMS.onOtherSet(name, other.config.inputs))
        })
      }
    }

    const mine = signature(at)
    if (sets.slice(0, at).some((_, i) => keyed[i]!.config && signature(i) === mine))
      add(SET_PROBLEMS.duplicateSet)
  })
  return problems
}
