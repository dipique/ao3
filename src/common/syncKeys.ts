import type { TextReplacement } from './data.ts'
import type { Rule } from './rules.ts'
import type { TrackedList } from './trackedLists.ts'

import { canonicalStringify } from './syncCodec.ts'
import { trackedKey } from './trackedLists.ts'

/**
 * What makes an entry of a synced list the same entry on another browser. The
 * deletion guard counts entries by these, and the merge of a pull pairs them by
 * these, so the two agree on what was removed and what was only edited.
 */

/** A rule is what it matches; its behaviour, colour and priority are edits to it. */
export function ruleKey(rule: Pick<Rule, 'target' | 'value' | 'pseud' | 'matcher'>): string {
  return canonicalStringify([rule.target, rule.value, rule.pseud ?? null, rule.matcher])
}

/** A replacement is what it finds; what it replaces that with is an edit to it. */
export function replacementKey(rule: Pick<TextReplacement, 'find'>): string {
  return rule.find
}

/**
 * A tracked list is its id. Its title, its tracking date and even its query are
 * edits to it: refining a list replaces its query and view filter and keeps its
 * id, so a pull that refined every list has lost none of them. An entry with no
 * usable id (storage nothing has repaired) falls back to its query.
 */
export function trackedListKey(entry: Pick<TrackedList, 'id' | 'url' | 'filter'>): string {
  return typeof entry.id === 'string' && entry.id ? `#${entry.id}` : `@${trackedKey(entry) ?? ''}`
}
