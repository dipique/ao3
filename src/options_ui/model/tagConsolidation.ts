import type { Rule, RulePriorityDefaults } from '../../common/rules.ts'
import type { SynonymRuleFix, TagSet } from '../../common/tagConsolidation.ts'

import { planSynonymRuleFixes, synonymRuleConflicts, tagNameKey, validateSets } from '../../common/tagConsolidation.ts'

/**
 * The Tag consolidation row's edit dialog: the draft of one set, what stops it
 * being saved, the rules it would make useless, and what saving writes.
 */

/** A set as the dialog edits it: synonym slots may be blank until it is saved. */
export interface SetDraft {
  prime: string
  synonyms: string[]
}

/** The draft for `set`, or for a new set: an empty prime and one synonym slot. */
export function openSetDraft(set?: TagSet): SetDraft {
  return set ? { prime: set.prime, synonyms: [...set.synonyms] } : { prime: '', synonyms: [''] }
}

/** The set a draft saves as: names trimmed, blank synonym slots dropped. */
export function draftSet(draft: SetDraft): TagSet {
  return {
    prime: draft.prime.trim(),
    synonyms: draft.synonyms.map(s => s.trim()).filter(Boolean),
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
 * The indexes in `rules` of the exact rules on tags the draft makes synonyms:
 * the rules saving it would leave with no effect. A tag that was a synonym of
 * this set already was weighed when it became one.
 */
export function newSynonymConflicts(rules: readonly Rule[], sets: readonly TagSet[], at: number | null, draft: SetDraft): number[] {
  const set = draftSet(draft)
  const already = new Set((at === null ? [] : sets[at]?.synonyms ?? []).map(tagNameKey))
  return synonymRuleConflicts(rules, { ...set, synonyms: set.synonyms.filter(s => !already.has(tagNameKey(s))) })
}

/** What saving the draft writes: the sets, and the rules with each fix chosen for them applied. */
export function planSetSave(
  current: { sets: readonly TagSet[], rules: readonly Rule[] },
  at: number | null,
  draft: SetDraft,
  fixes: ReadonlyMap<number, SynonymRuleFix>,
  defaults: RulePriorityDefaults,
): { sets: TagSet[], rules: Rule[] } {
  const { sets } = withDraft(current.sets, at, draft)
  return { sets, rules: planSynonymRuleFixes(current.rules, draftSet(draft).prime, fixes, defaults) }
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

/** What a row of the list shows for a set. */
export function setRow(set: TagSet): { prime: string, synonyms: string } {
  return { prime: set.prime, synonyms: set.synonyms.join(', ') }
}

/** `sets` without the set at `at`. */
export function withoutSet(sets: readonly TagSet[], at: number): TagSet[] {
  return sets.filter((_, i) => i !== at)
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

/** What the dialog says above the rules a new synonym leaves with no effect. */
export function synonymRulesIntro(prime: string): string {
  return `These rules are on tags that will become synonyms of "${prime.trim()}", so they would stop working. Choose what happens to each.`
}
