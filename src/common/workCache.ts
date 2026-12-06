/**
 * How much of a work the extension keeps: nothing, its blurb (in the shared
 * blurb store), or its text as well (in the work-text cache).
 */
export type WorkCacheState = 'none' | 'blurb' | 'text'

/**
 * A work's state from what the two stores hold. Text kept without its blurb
 * (cached by a job or a visit to the work's page, its blurb since discarded)
 * counts as the text, so a press from there forgets it.
 */
export function workCacheState({ blurb, text }: { blurb: boolean, text: boolean }): WorkCacheState {
  if (text)
    return 'text'
  return blurb ? 'blurb' : 'none'
}

/** What pressing a work's cache button does: keep its blurb, then its text, then forget both. */
export type WorkCacheStep = 'keepBlurb' | 'keepText' | 'forget'

export function nextWorkCacheStep(state: WorkCacheState): WorkCacheStep {
  switch (state) {
    case 'none': return 'keepBlurb'
    case 'blurb': return 'keepText'
    case 'text': return 'forget'
  }
}

/** The button's hover text and accessible name in each state: what is kept, and what a press does. */
export const WORK_CACHE_LABELS: Record<WorkCacheState, string> = {
  none: 'Not cached. Click to cache the blurb',
  blurb: 'Blurb cached. Click to cache the text',
  text: 'Blurb and text cached. Click to remove both',
}

/** The button's hover text while a press is under way. */
export const WORK_CACHE_BUSY = 'Caching…'

/** AO3 kept asking us to wait while the text was being fetched. */
export const WORK_TEXT_RATE_LIMITED = 'AO3 asked to slow down. Try caching the text again in a few minutes.'

/** The text could not be had, with AO3's reason where there is one. */
export function workTextFailed(reason?: string): string {
  return reason ? `Could not cache the text: ${reason}` : 'Could not cache the text.'
}

/** The blurb could not be kept or the cache could not be cleared. */
export const WORK_CACHE_FAILED = 'Could not update this work\'s cache.'
