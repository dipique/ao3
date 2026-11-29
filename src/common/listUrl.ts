/**
 * Page-number handling for an AO3 listing URL.
 *
 * Pure — no DOM, no browser APIs, no imports — so it loads under a plain
 * `node --test` (see `test/searchView/listUrl.test.mjs`).
 *
 * A snapshot's stored `listUrl` names the listing, not a particular page of it:
 * it may have been captured from page 3, and AO3's own links carry whatever page
 * they came from. So the page is always *set*, never appended, and every other
 * part of the URL — the `show=to-read` of a Marked for Later list, a text
 * search's whole query — is left exactly as it was.
 */

/**
 * `listUrl` with its `page` query parameter set to `page`.
 *
 * Throws on a relative URL: a stored `listUrl` is always absolute (the sources
 * build it through `getArchiveLink`), and quietly resolving one against whatever
 * document happened to be current is how a refresh ends up scraping the wrong
 * site.
 */
export function withPage(listUrl: string, page: number): string {
  const url = new URL(listUrl)
  url.searchParams.set('page', String(page))
  return url.href
}

/**
 * Whether `address` is page `page` of the listing `listUrl` names: the same
 * listing, its query the same in any order, and its own page — none counts as
 * the first — the one asked about. A fragment is no part of it.
 */
export function isPageOf(address: string, listUrl: string, page: number): boolean {
  const at = new URL(address)
  const list = new URL(listUrl)
  if (at.origin !== list.origin || at.pathname !== list.pathname)
    return false
  if (Number(at.searchParams.get('page') ?? 1) !== page)
    return false
  const rest = (url: URL): string => [...url.searchParams].filter(([name]) => name !== 'page').map(pair => pair.join('=')).sort().join('&')
  return rest(at) === rest(list)
}

/**
 * Whether the listing at `listUrl` runs from the work updated last: sorted by
 * date updated (`revised_at`) and not oldest first. `byDefault` says whether a
 * listing that names no sort is sorted that way, as a filtered listing is and
 * a works search isn't.
 */
export function newestUpdatedFirst(listUrl: string, byDefault: boolean): boolean {
  const params = new URL(listUrl).searchParams
  const column = params.get('work_search[sort_column]')
  if (params.get('work_search[sort_direction]') === 'asc')
    return false
  return column === null ? byDefault : column === 'revised_at'
}
