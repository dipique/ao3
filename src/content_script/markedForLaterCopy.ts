import type { BlurbSource } from '#common'

import { listKeyIgnoringCase, parseUser } from '#common'
import { parseWork } from '#content_script/blurb.js'
import { pristineBlurb, putOnSnapshot } from '#content_script/searchView/cache.ts'

/** Where the Marked for Later list of `userId` is stored, as the list's own page names them. */
export function markedForLaterKey(userId: string): string {
  return `marked-for-later:${userId}`
}

/**
 * The key the Marked for Later list of `userId` is stored under, whatever case
 * the page that stored it named them in; null while none is stored.
 */
export function storedMarkedForLaterKey(userId: string): Promise<string | null> {
  return listKeyIgnoringCase(markedForLaterKey(userId))
}

/**
 * Whose Marked for Later list this page is, when it is the signed-in reader's
 * own — the one page the list's search view opens on, and every work on it is
 * marked for later. Null on any other page, someone else's included.
 */
export function ownMarkedForLaterPage(): string | null {
  const pageUser = location.pathname.match(/^\/users\/([^/]+)\/readings\/?$/)?.[1]
  if (!pageUser || new URLSearchParams(location.search).get('show') !== 'to-read')
    return null
  if (!document.body.classList.contains('logged-in'))
    return null
  const currentUser = parseUser(document)?.userId
  return currentUser?.toLowerCase() === pageUser.toLowerCase() ? pageUser : null
}

/**
 * Put a work the reader just saved for later — or found saved — first on the
 * stored copy of their Marked for Later list, with `blurb` as its blurb
 * ({@link putOnSnapshot}). The blurb may be one on the page, decorated: what is
 * stored is a pristine copy of it. Nothing is written while no copy is stored.
 *
 * First is where AO3 puts it: the list runs from the work last visited, and
 * saving a work for later counts as a visit.
 */
export async function putOnMarkedForLater(userId: string, blurb: HTMLLIElement, src: BlurbSource): Promise<void> {
  const key = await storedMarkedForLaterKey(userId)
  if (!key)
    return
  const work = parseWork(pristineBlurb(blurb), 0)
  work.src = src
  work.seenAt = Date.now()
  await putOnSnapshot(key, [work])
}
