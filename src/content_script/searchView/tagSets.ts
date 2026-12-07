import type { Options } from '#common'
import type { Work } from '#content_script/blurb.js'

import { tagSetIndexFor } from '#common'

import { tagSetView } from './engine.ts'

/**
 * Stamp each work's {@link Work.tagView} from the reader's tag sets, so the
 * view's facets and text search read the changed tags.
 * Runs on every load, before the hide pass, whose kept values are facet values.
 * Always writes the field, since a view reopened from memory is handed the same
 * work objects the last load stamped.
 */
export function applyTagSetViews(works: readonly Work[], options: Pick<Options, 'tagSets'>): void {
  const index = tagSetIndexFor(options)
  for (const work of works)
    work.tagView = tagSetView(work, index)
}
