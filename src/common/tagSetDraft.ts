import type { TagType as TagTypeT } from './data.ts'
import type { Rule, RulePriorityDefaults } from './rules.ts'
import type { SynonymRuleFix, TagListConfig, TagSet, TagSetAction, TagSetOutput } from './tagSets.ts'

import { TagType } from './data.ts'
import { RULE_ACTIONS, ruleSubject } from './rules.ts'
import { OUTPUT_TYPES, planSynonymRuleFixes, retargetConflicts, retargetsRules, TAG_SET_ACTIONS, tagNameKey, validateSets } from './tagSets.ts'

/**
 * The tag set editor's draft: one set as it is being edited, what stops it
 * being saved, the rules it would make useless, and what saving writes. Shared
 * by the options page's dialog and the editor a works listing opens.
 */

/** An output as the dialog edits it: no type of its own is `null`, the type of the tag it replaces. */
export interface OutputDraft {
  name: string
  type: TagTypeT | null
}

/** A set as the dialog edits it: its slots may be blank until it is saved. */
export interface SetDraft {
  action: TagSetAction
  inputs: string[]
  outputs: OutputDraft[]
}

/** What an output's type select offers: the type of the tag it replaces, then the types an output may have. */
export const OUTPUT_TYPE_CHOICES: readonly { value: TagTypeT | null, label: string }[] = [
  { value: null, label: 'Same type as the tag it replaces' },
  ...OUTPUT_TYPES.map(type => ({ value: type, label: TagType.toPluralString(type) })),
]

/** The draft for `set`, or for a new Consolidate set: one empty slot in each list. */
export function openSetDraft(set?: TagSet): SetDraft {
  if (!set)
    return { action: 'consolidate', inputs: [''], outputs: [{ name: '', type: null }] }
  return {
    action: set.action,
    inputs: set.inputs.length > 0 ? [...set.inputs] : [''],
    outputs: set.outputs.length > 0 ? set.outputs.map(o => ({ name: o.name, type: o.type ?? null })) : [{ name: '', type: null }],
  }
}

/**
 * The draft a tag dropped on another opens: a Consolidate set with the dropped
 * tag its synonym and the other its prime. Null when either is blank or both
 * are the same tag.
 */
export function consolidateDraft(dropped: string, onto: string): SetDraft | null {
  const synonym = dropped.trim()
  const prime = onto.trim()
  if (!synonym || !prime || tagNameKey(synonym) === tagNameKey(prime))
    return null
  return { action: 'consolidate', inputs: [synonym], outputs: [{ name: prime, type: null }] }
}

/**
 * The set a draft saves as: names trimmed, blank slots dropped, and an
 * output's type kept only where the action lets outputs have their own.
 */
export function draftSet(draft: SetDraft): TagSet {
  const typed = Object.hasOwn(TAG_SET_ACTIONS, draft.action) && TAG_SET_ACTIONS[draft.action].outputs.allowTagTypeMixing === true
  return {
    action: draft.action,
    inputs: draft.inputs.map(s => s.trim()).filter(Boolean),
    outputs: draft.outputs.flatMap((o): TagSetOutput[] => {
      const name = o.name.trim()
      if (!name)
        return []
      return typed && o.type !== null && OUTPUT_TYPES.includes(o.type) ? [{ name, type: o.type }] : [{ name }]
    }),
  }
}

/** `sets` with the draft saved: in place of the set at `at`, or added when `at` is null. */
function withDraft(sets: readonly TagSet[], at: number | null, draft: SetDraft): { sets: TagSet[], at: number } {
  const set = draftSet(draft)
  if (at === null)
    return { sets: [...sets, set], at: sets.length }
  return { sets: sets.map((s, i) => i === at ? set : s), at }
}

/**
 * Why the draft can't be saved, empty when it can: its own problems, or failing
 * those, any it would cause in the other sets that they didn't have already. A
 * clash between two sets is reported on both, so the draft's side is enough
 * when it has one.
 */
export function draftProblems(sets: readonly TagSet[], at: number | null, draft: SetDraft): string[] {
  const before = new Set(validateSets(at === null ? sets : sets.filter((_, i) => i !== at)).map(p => p.message))
  const next = withDraft(sets, at, draft)
  const problems = validateSets(next.sets)
  const own = problems.filter(p => p.set === next.at)
  const caused = own.length > 0 ? own : problems.filter(p => !before.has(p.message))
  return [...new Set(caused.map(p => p.message))]
}
/**
 * The indexes in `rules` of the exact rules on the draft's inputs that saving
 * would leave with no effect, when its action offers to move them. A tag that
 * was already an input of this set, under an action that offered the same,
 * was weighed then.
 */
export function newRetargetConflicts(rules: readonly Rule[], sets: readonly TagSet[], at: number | null, draft: SetDraft): number[] {
  const set = draftSet(draft)
  const before = at === null ? undefined : sets[at]
  const already = new Set(before && retargetsRules(before.action) ? before.inputs.map(tagNameKey) : [])
  return retargetConflicts(rules, { ...set, inputs: set.inputs.filter(s => !already.has(tagNameKey(s))) })
}

/** Where saving the draft moves the rules it offers to move: the first output the set saves. */
export function retargetTarget(draft: SetDraft): string {
  return draftSet(draft).outputs[0]?.name ?? ''
}

/**
 * What a press of Save does about the rules saving would leave with no
 * effect: `now`, found as Save is pressed, against `asked`, the rules the
 * dialog listed last (null when it listed none). Rules to list are returned as
 * `ask`, each with its choice so far or pointed at the target. Otherwise the
 * set is saved with `fixes`: the choices for exactly the rules asked about, or
 * none at all when there's nothing to ask about.
 */
export function rulesStep<R>(asked: readonly R[] | null, now: readonly R[], chosen: ReadonlyMap<R, SynonymRuleFix>): { ask?: R[], fixes: Map<R, SynonymRuleFix> } {
  if (now.length === 0)
    return { fixes: new Map() }
  const fixes = new Map(now.map(rule => [rule, chosen.get(rule) ?? 'retarget' as SynonymRuleFix]))
  const same = asked !== null && asked.length === now.length && now.every(rule => asked.includes(rule))
  return same ? { fixes } : { ask: [...now], fixes }
}

/** Whether a list shows its slots as a list, with add and remove: a list that takes several, or one holding more than it may. */
export function showsSlotList(list: TagListConfig | undefined, count: number): boolean {
  return !list || list.allowMultiple || count > 1
}

/**
 * What saving the draft writes: the sets, and the rules with each fix chosen
 * for them applied, moved rules pointing at the set's first output. A set whose
 * action moves no rules leaves them alone.
 */
export function planSetSave(
  current: { sets: readonly TagSet[], rules: readonly Rule[] },
  at: number | null,
  draft: SetDraft,
  fixes: ReadonlyMap<number, SynonymRuleFix>,
  defaults: RulePriorityDefaults,
): { sets: TagSet[], rules: Rule[] } {
  const { sets } = withDraft(current.sets, at, draft)
  const set = draftSet(draft)
  if (!retargetsRules(set.action))
    return { sets, rules: [...current.rules] }
  return { sets, rules: planSynonymRuleFixes(current.rules, retargetTarget(draft), fixes, defaults) }
}

/**
 * The fixes chosen for rules, by where each rule is in `rules` now. The dialog
 * keeps the rules themselves while it asks, so a rule moved by a change made
 * elsewhere meanwhile is still the one fixed, and one removed is left out.
 */
export function fixesAt(rules: readonly Rule[], chosen: ReadonlyMap<Rule, SynonymRuleFix>): Map<number, SynonymRuleFix> {
  const fixes = new Map<number, SynonymRuleFix>()
  for (const [rule, fix] of chosen) {
    const at = rules.indexOf(rule)
    if (at !== -1)
      fixes.set(at, fix)
  }
  return fixes
}

/** What the dialog's button that adds a slot to a list says, from the list's entry name. */
export function addSlotLabel(list: TagListConfig): string {
  return `Add ${/^[aeiou]/i.test(list.itemName) ? 'an' : 'a'} ${list.itemName}`
}

/** The three things the dialog offers to do with a rule a new synonym leaves with no effect, for a set whose prime is `prime`. */
export function synonymRuleFixes(prime: string): { value: SynonymRuleFix, label: string, hint: string }[] {
  const name = prime.trim()
  return [
    { value: 'retarget', label: `Move to "${name}"`, hint: `Change the rule to match "${name}" instead` },
    { value: 'delete', label: 'Delete', hint: 'Delete the rule' },
    { value: 'keep', label: 'Keep', hint: 'Keep the rule as it is: it does nothing while its tag is a synonym' },
  ]
}

/** What the editor says a rule the draft would leave with no effect does: its action, then what it matches. */
export function conflictRuleLine(rule: Rule): string {
  const behavior = rule.behavior === 'none'
    ? 'Disabled'
    : RULE_ACTIONS.find(a => a.value === (rule.behavior ?? 'hide'))?.label ?? 'Hide Work'
  return `${behavior}: ${ruleSubject(rule)}`
}

/** What the dialog says above the rules a new synonym leaves with no effect. */
export function synonymRulesIntro(prime: string): string {
  return `These rules are on tags that will become synonyms of "${prime.trim()}", so they would stop working. Choose what happens to each.`
}
