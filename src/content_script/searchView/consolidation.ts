import type { Options } from '#common'
import type { Work } from '#content_script/blurb.js'

import { consolidationIndexFor } from '#common'

import { consolidatedTagView } from './engine.ts'

/**
 * Stamp each work's {@link Work.tagView} from the reader's tag consolidation,
 * so the view's facets and text search read primes in place of their synonyms.
 * Runs on every load, before the hide pass, whose kept values are facet values.
 * Always writes the field, since a view reopened from memory is handed the same
 * work objects the last load stamped.
 */
export function applyConsolidation(works: readonly Work[], options: Options): void {
  const index = consolidationIndexFor(options)
  for (const work of works)
    work.tagView = consolidatedTagView(work, index)
}
