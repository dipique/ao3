/**
 * Where the reader handles' arrows jump to, on a page showing a whole
 * multi-chapter work: the previous/next chapter, and the top/bottom of the page.
 *
 * The chapter being read is the last one whose top has reached the top of the
 * viewport. At the bottom of the page a short last chapter can't scroll that
 * far, so there the last chapter whose top is on screen counts instead.
 */

export const CHAPTER_NAV_LABELS = {
  top: 'Jump to top',
  previous: 'Previous chapter',
  next: 'Next chapter',
  bottom: 'Jump to bottom',
} as const

export type NavDirection = keyof typeof CHAPTER_NAV_LABELS

/** Each arrow's `data-ao3e-action`. */
export const CHAPTER_NAV_ACTIONS: Record<NavDirection, string> = {
  top: 'jump-top',
  previous: 'previous-chapter',
  next: 'next-chapter',
  bottom: 'jump-bottom',
}

/** A chapter scrolled to the top may land a fraction of a pixel short; it still counts as reached. */
export const CHAPTER_ARRIVAL_SLACK_PX = 2

export interface ChapterView {
  viewportHeight: number
  /** The page is scrolled as far down as it goes. */
  atBottom: boolean
}

export interface ChapterJumps {
  previous: number | null
  next: number | null
}

/** `tops` are each chapter's top edge relative to the viewport, in page order. */
export function chapterJumps(tops: readonly number[], view: ChapterView): ChapterJumps {
  const line = view.atBottom ? view.viewportHeight : CHAPTER_ARRIVAL_SLACK_PX
  let current = -1
  for (const [i, top] of tops.entries()) {
    if (top < line)
      current = i
  }
  return {
    previous: current > 0 ? current - 1 : null,
    next: current + 1 < tops.length ? current + 1 : null,
  }
}

export interface PageView {
  scrollY: number
  atBottom: boolean
}

/** Whether there is anywhere to go by jumping to the top, or to the bottom, of the page. */
export function pageJumps(view: PageView): { top: boolean, bottom: boolean } {
  return { top: view.scrollY > 0, bottom: !view.atBottom }
}
