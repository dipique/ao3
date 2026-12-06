/**
 * What a listing blurb says, as fields rather than markup: what a work page
 * gives to build a blurb from, and what the options page's blurb display test
 * edits. One account of the blurb, so the markup built from it is AO3's
 * whichever of the two it came from.
 */

/** A tag link: its name, and the archive address it points at when that is known. */
export interface TagRef {
  name: string
  href?: string
}

/**
 * One byline link. With no `text`, the byline shows `pseud (user)`, or the
 * user alone where the two are the same; with no `href`, it links the pseud's
 * page, AO3's own default pseud being the user's name.
 */
export interface AuthorRef {
  userId: string
  pseud?: string
  text?: string
  href?: string
}

/** A series the work is part of, and where in it. */
export interface SeriesRef {
  id: string
  name: string
  part: number
}

/** The blurb's stats, each as AO3 writes it ("1,101", "2/?"); a stat left out isn't shown. */
export interface BlurbStats {
  words?: string
  chapters?: string
  comments?: string
  kudos?: string
  bookmarks?: string
  hits?: string
}

export const STAT_NAMES = ['words', 'chapters', 'comments', 'kudos', 'bookmarks', 'hits'] as const satisfies readonly (keyof BlurbStats)[]

export interface BlurbFields {
  workId: string
  title: string
  /** Empty for a work posted anonymously, whose byline is {@link BlurbFields.byline}. */
  authors: AuthorRef[]
  /** The byline of a work with no author links; `Anonymous` unless it says otherwise. */
  byline?: string
  restricted?: boolean
  fandoms: TagRef[]
  rating: string | null
  warnings: TagRef[]
  categories: string[]
  relationships: TagRef[]
  characters: TagRef[]
  freeforms: TagRef[]
  series: SeriesRef[]
  /** The summary's markup, as AO3 sanitised it. */
  summaryHtml: string
  language: string | null
  stats: BlurbStats
  /** When the work was last updated: epoch seconds, and as the blurb shows it ("19 Jun 2012"). */
  date: { epoch: number, display: string } | null
}

/** The ratings AO3 offers, and the class its symbol sprite draws each with. */
export const RATING_CLASSES: Readonly<Record<string, string>> = {
  'General Audiences': 'rating-general-audience',
  'Teen And Up Audiences': 'rating-teen',
  'Mature': 'rating-mature',
  'Explicit': 'rating-explicit',
  'Not Rated': 'rating-notrated',
}

/** The categories AO3 offers, and the class its symbol sprite draws each with. */
export const CATEGORY_CLASSES: Readonly<Record<string, string>> = {
  'F/F': 'category-femslash',
  'M/M': 'category-slash',
  'F/M': 'category-het',
  'Gen': 'category-gen',
  'Multi': 'category-multi',
  'Other': 'category-other',
}

export const NO_WARNINGS = 'No Archive Warnings Apply'
export const CHOSE_NO_WARNINGS = 'Creator Chose Not To Use Archive Warnings'

/** The archive warnings AO3 offers. */
export const WARNING_NAMES = [CHOSE_NO_WARNINGS, 'Graphic Depictions Of Violence', 'Major Character Death', NO_WARNINGS, 'Rape/Non-Con', 'Underage Sex'] as const

/** The class AO3's sprite draws a set of warnings with. */
export function warningClass(names: readonly string[]): string {
  if (names.includes(NO_WARNINGS))
    return 'warning-no'
  return names.includes(CHOSE_NO_WARNINGS) ? 'warning-choosenotto' : 'warning-yes'
}

/** The class AO3's sprite draws a set of categories with. */
export function categoryClass(names: readonly string[]): string {
  return names.length > 1 ? 'category-multi' : CATEGORY_CLASSES[names[0]!] ?? 'category-other'
}

/** Whether a `chapters` stat ("2/3", "5/?") says the work is finished. */
export function chaptersComplete(chapters: string | undefined): boolean {
  const [written, total] = (chapters ?? '').split('/').map(part => Number.parseInt(part.replace(/\D/g, ''), 10))
  return total !== undefined && !Number.isNaN(total) && written !== undefined && written >= total
}

/** Where one author link points. */
export function authorHref(author: AuthorRef): string {
  return author.href ?? `/users/${encodeURIComponent(author.userId)}/pseuds/${encodeURIComponent(author.pseud ?? author.userId)}`
}

/** The byline text of one author link. */
export function authorText(author: AuthorRef): string {
  if (author.text)
    return author.text
  return author.pseud && author.pseud !== author.userId ? `${author.pseud} (${author.userId})` : author.userId
}
