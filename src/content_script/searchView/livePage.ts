import { isPageOf } from '#common'

/**
 * The page the reader is on, as AO3 served it, for a view reading the listing
 * it is a page of: that page needn't be asked for again.
 *
 * Copied once, as the content script first runs and before any unit has
 * decorated a blurb, and only on a page with blurbs on it. Handed out once,
 * and only while young ({@link LIVE_PAGE_FRESH_MS}): a refresh asked for long
 * after the page loaded wants the listing as it is now.
 */

/** How long after the page loaded its copy stands in for a request. */
export const LIVE_PAGE_FRESH_MS = 5 * 60_000

let live: { html: string, address: string, at: number } | null = null
let captured = false

/** Copy the page as it is now. Only the first call on a page counts. */
export function captureLivePage(now = Date.now()): void {
  if (captured)
    return
  captured = true
  if (document.querySelector('li.blurb'))
    live = { html: document.documentElement.outerHTML, address: location.href, at: now }
}

/**
 * The page as AO3 served it, when it is page 1 of `listUrl` and still young;
 * once. Undefined otherwise, and the page is asked for.
 */
export function livePageOne(listUrl: string, now = Date.now()): Document | undefined {
  if (!live || now - live.at >= LIVE_PAGE_FRESH_MS || !isPageOf(live.address, listUrl, 1))
    return undefined
  const { html } = live
  live = null
  return new DOMParser().parseFromString(html, 'text/html')
}
