/**
 * The date of a list's stored copy, as the page that shows the list holds it.
 *
 * A refresh stopped or failed on the way keeps the pages it read, over the
 * works stored, only where the copy stored is the one it began over: a copy
 * written since is another read's, which has the list now. It tells the two
 * apart by the copy's date. So the date a page holds has to be the stored
 * copy's own, to the millisecond: the one its write resolved to, not a second
 * reading of the clock.
 */

/**
 * Whether `copy`, the list's copy as stored now, is the one a refresh began
 * over: the one dated `began`, or none where none was stored.
 */
export function isCopyBegunOver(began: number | undefined, copy: { scrapedAt: number } | null | undefined): boolean {
  return copy?.scrapedAt === began
}
