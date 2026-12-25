import type { Tag } from './data.ts'
import type { MatchableBlurb, Rule, RulePriorityDefaults } from './rules.ts'

import { rulePriority, rulesMatchingBlurb } from './rules.ts'

/**
 * Work scores: how much the reader's rules like a work, summed over the rules
 * matching it, of which each tag counts only its strongest. Whether the work is
 * shown is still settled by the priority contest; the score only orders a list.
 */

/** What each sign of points is multiplied by. */
export interface ScoreMultipliers {
  added: number
  subtracted: number
}

export const SCORE_MULTIPLIERS: Readonly<ScoreMultipliers> = { added: 1, subtracted: 1 }

/** Whether a rule adds to a work's score (1), subtracts from it (-1) or has no say in it (0). */
function scoreSign(rule: Rule): 1 | -1 | 0 {
  switch (rule.behavior ?? 'hide') {
    case 'hide':
    case 'collapse':
      return -1
    case 'invert':
    case 'highlight':
      return 1
    default:
      return 0
  }
}

/**
 * What a rule matching a work adds to its score: its priority + 1, so a rule at
 * priority 0 still counts, times the multiplier for its sign. Hide and Collapse
 * subtract, Always show and Highlight add, and Hide Tag and disabled rules are
 * worth nothing.
 */
export function rulePoints(rule: Rule, defaults: RulePriorityDefaults, multipliers: ScoreMultipliers = SCORE_MULTIPLIERS): number {
  const worth = rulePriority(rule, defaults) + 1
  switch (scoreSign(rule)) {
    case -1: return -worth * multipliers.subtracted
    case 1: return worth * multipliers.added
    case 0: return 0
  }
}

/**
 * The one rule that scores a tag, of those matching it: the highest priority. A
 * tie goes to a rule that adds, as "always show" wins one over a hide, then to
 * the first listed. Undefined when none of them scores.
 */
function strongestScoringRule(rules: readonly Rule[], defaults: RulePriorityDefaults): Rule | undefined {
  let best: Rule | undefined
  for (const rule of rules) {
    if (scoreSign(rule) === 0)
      continue
    const lead = best ? rulePriority(rule, defaults) - rulePriority(best, defaults) : 1
    if (lead > 0 || (lead === 0 && scoreSign(rule) > scoreSign(best!)))
      best = rule
  }
  return best
}

/**
 * A work's score: the points of the strongest rule on each of its tags, and of
 * every rule matching its authors, its series or the work itself. Each rule
 * counts once however many of the work's tags it scores. Pass the blurb with
 * the tag sets applied, so a rule on a tag a set replaces counts for nothing.
 */
export function scoreOf<T extends Tag>(rules: readonly Rule[], blurb: MatchableBlurb<T>, defaults: RulePriorityDefaults, multipliers: ScoreMultipliers = SCORE_MULTIPLIERS): number {
  const scoring = new Set(rulesMatchingBlurb(rules, blurb).flatMap(({ subject, rules: matched }) =>
    subject.kind === 'tag' ? strongestScoringRule(matched, defaults) ?? [] : matched))
  let score = 0
  for (const rule of scoring)
    score += rulePoints(rule, defaults, multipliers)
  return score
}

/** The hover text on a work's title naming its score, a fraction kept to two places. */
export function scoreHover(score: number): string {
  return `Score: ${Number(score.toFixed(2))}`
}
