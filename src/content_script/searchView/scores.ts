import type { Options } from '#common'
import type { Work } from '#content_script/blurb.js'

import { scoreOf, tagSetIndexFor, withTagSets } from '#common'
import { blurbOf } from '#content_script/blurb.js'

/**
 * Stamp each work's {@link Work.score} from the reader's rules, over its tags
 * with the tag sets applied. Runs on every load and for every source, including the lists
 * where the rules hide nothing, since a score only orders the list. With the
 * rules switched off every score is 0.
 */
export function applyScores(works: readonly Work[], options: Pick<Options, 'rules' | 'tagSets'>): void {
  const rules = options.rules.enabled ? options.rules.filters : []
  const index = tagSetIndexFor(options)
  for (const work of works)
    work.score = rules.length ? scoreOf(rules, withTagSets(blurbOf(work), index), options.rules) : 0
}
