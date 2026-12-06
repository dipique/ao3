import type { BlurbFields, HideMode, Options } from '#common'

import { getBlurb, rememberBlurb } from './blurb.ts'
import { buildBlurb, fieldsFromBlurb, workPageFields, workPageSeries } from './blurbMarkup.tsx'
import { readRecords } from './searchView/blurbStore.ts'
import { decorateBlurb } from './searchView/decorate.ts'
import { pristineBlurb } from './searchView/pristine.ts'
import { fetchWorkBlurbs } from './searchView/workPageBlurb.tsx'
import { hideVerdict } from './units/HideWorks.tsx'

/**
 * One blurb drawn away from AO3, as a listing draws it: the options page's
 * blurb display test. It goes through the same per-blurb decoration a search
 * view gives its works, so what the reader sees is what their options do on
 * AO3, less what only a whole listing has (the menus, the floating toolbar).
 */

/**
 * Draw `fields` as the only blurb in `list` under `options`, and say how the
 * options take it out of a listing, if they do. A work a listing would leave
 * out altogether is drawn collapsed instead, with the reasons it would be
 * hidden, as a search view draws a work whose exclusion the reader lifted.
 */
export function drawTestBlurb(list: Element, fields: BlurbFields, options: Options): HideMode | null {
  const li = buildBlurb(fields)
  const blurb = getBlurb(li)
  rememberBlurb(li, blurb)
  const { mode } = hideVerdict(blurb, options)
  if (mode === 'hide')
    li.dataset.ao3eFiltered = ''
  list.replaceChildren(li)
  decorateBlurb(li, options)
  return mode
}

/** A stored blurb's markup as an element, stripped of anything drawn on it. */
function storedBlurb(html: string): Element | null {
  const template = document.createElement('template')
  template.innerHTML = html
  const li = template.content.firstElementChild
  return li ? pristineBlurb(li, { inPlace: true }) : null
}

/** A work to test with, or what came back from AO3 when there was none. */
export type TestBlurbLoad
  = | { fields: BlurbFields, from: 'cache' | 'archive' }
    | { fields: null, failed: string[], gone: string[], blocked: boolean }

/**
 * The blurb of work `workId`: the one this browser keeps, if any, else built
 * from the work's own page, with the series it is part of.
 */
export async function loadTestBlurb(workId: string, signal?: AbortSignal): Promise<TestBlurbLoad> {
  const html = (await readRecords([workId])).get(workId)?.html
  const stored = html ? storedBlurb(html) : null
  if (stored)
    return { fields: fieldsFromBlurb(stored), from: 'cache' }

  let fields: BlurbFields | null = null
  const { failed, gone, blocked } = await fetchWorkBlurbs([workId], {
    signal,
    concurrency: 1,
    withPage: async (page) => {
      const read = workPageFields(page, workId)
      if (read)
        fields = { ...read, series: workPageSeries(page) }
    },
  })
  return fields ? { fields, from: 'archive' } : { fields: null, failed, gone, blocked }
}
