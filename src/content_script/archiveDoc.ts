import { parseDocument, ResponseStatusError } from '#common'

import { fetchWithRetry, PATIENCE } from './archiveFetch.ts'

/**
 * Fetch an AO3 page and parse it, through the same pacing and rate-limit
 * handling as every other request ({@link fetchWithRetry}): it waits its turn,
 * and sits out a refusal rather than adding to it. Anything but a 200 throws a
 * {@link ResponseStatusError}, a refusal still standing once `patience` is
 * spent included. The page's CSRF token is kept for the next form post, as
 * `parseDocument` keeps it.
 */
export async function fetchArchiveDocument(url: string, opts: { signal?: AbortSignal, patience?: number } = {}): Promise<Document> {
  const res = await fetchWithRetry(url, opts.signal, opts.patience ?? PATIENCE.interactive)
  if (res.status !== 200)
    throw new ResponseStatusError(res.status, res.headers.get('Retry-After'))
  return parseDocument(res)
}
