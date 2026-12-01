import type { Tag } from './data.ts'
import type { MatchableBlurb, Rule, RulePriorityDefaults } from './rules.ts'

import { rulePriority, rulesMatchingBlurb } from './rules.ts'

/**
 * Work scores: how much the reader's rules like a work, summed over every rule
 * matching it. Whether the work is shown is still settled by the priority
 * contest; the score only orders a list.
 */

/** What each sign of points is multiplied by. */
export interface ScoreMultipliers {
  added: number
  subtracted: number
}

export const SCORE_MULTIPLIERS: Readonly<ScoreMultipliers> = { added: 1, subtracted: 1 }

/**
 * What a rule matching a work adds to its score: its priority + 1, so a rule at
 * priority 0 still counts, times the multiplier for its sign. Hide and Collapse
 * subtract, Always show and Highlight add, and Hide Tag and disabled rules are
 * worth nothing.
 */
export function rulePoints(rule: Rule, defaults: RulePriorityDefaults, multipliers: ScoreMultipliers = SCORE_MULTIPLIERS): number {
  const worth = rulePriority(rule, defaults) + 1
  switch (rule.behavior ?? 'hide') {
    case 'hide':
    case 'collapse':
      return -worth * multipliers.subtracted
    case 'invert':
    case 'highlight':
      return worth * multipliers.added
    default:
      return 0
  }
}

/**
 * A work's score: the points of every rule matching it, each rule counted once
 * however many of the work's tags it matches. Pass the blurb with the tag sets
 * applied, so a rule on a tag a set replaces counts for nothing.
 */
export function scoreOf<T extends Tag>(rules: readonly Rule[], blurb: MatchableBlurb<T>, defaults: RulePriorityDefaults, multipliers: ScoreMultipliers = SCORE_MULTIPLIERS): number {
  const matched = new Set(rulesMatchingBlurb(rules, blurb).flatMap(match => match.rules))
  let score = 0
  for (const rule of matched)
    score += rulePoints(rule, defaults, multipliers)
  return score
}

/** The hover text on a work's title naming its score, a fraction kept to two places. */
export function scoreHover(score: number): string {
  return `Score: ${Number(score.toFixed(2))}`
}
