/**
 * Whether the dates cached for a work lack one of its chapters, so its
 * chapter index is to be read again. `lastChapter` is the last chapter's
 * place on the page, counting from 0.
 *
 * Pure, so it loads under a plain `node --test`.
 */
export function lacksChapter(cached: readonly string[] | undefined, lastChapter: number): boolean {
  return cached === undefined || cached.length <= lastChapter
}
