import type { Work } from '#content_script/blurb.js'

import { fetchWithRetry, PATIENCE } from '#content_script/archiveFetch.js'
import { parseWork } from '#content_script/blurb.js'
import { buildBlurb, workPageFields } from '#content_script/blurbMarkup.tsx'

import { pristineBlurb } from './pristine.ts'

/**
 * A listing blurb, built from a work's own page.
 *
 * For a work a list wants but its listing doesn't have — the read list's works
 * are the reader's marks, and a work marked read without being opened is in no
 * AO3 history. Everything a blurb says is on the work page too (rating, tags,
 * byline, summary, stats), so this lays it out in AO3's own blurb markup, and
 * from there it is a work like any other: {@link parseWork} reads it, the view
 * facets and decorates it, and the snapshot stores its HTML.
 *
 * Not a perfect copy. A blurb's `updated_at` is to the second and the work page
 * only gives a day, so it is stamped midnight UTC of that day; and the series a
 * work belongs to is left off, as nothing downstream reads it.
 */

/**
 * Build a listing blurb for `workId` from its work page, or null if `doc` isn't
 * one — a login page, an adult-content gate, a notice that the work is gone.
 */
export function blurbFromWorkPage(doc: Document, workId: string): HTMLLIElement | null {
  const fields = workPageFields(doc, workId)
  return fields ? buildBlurb(fields) : null
}

/**
 * A listing blurb for the work page the reader is on, built from the page as
 * AO3 served it: the parts {@link blurbFromWorkPage} reads are copied out and
 * stripped of what the extension did to them ({@link pristineBlurb}). Taken
 * before the page is decorated it also misses what can't be stripped, such as
 * a text replacement's rewrite of the summary. Null when the page isn't a work
 * page.
 */
export function blurbFromLivePage(workId: string): HTMLLIElement | null {
  const meta = document.querySelector('dl.work.meta')
  const preface = document.querySelector('#workskin > .preface.group')
  if (!meta || !preface)
    return null
  const page = document.implementation.createHTMLDocument('')
  const workskin = page.createElement('div')
  workskin.id = 'workskin'
  workskin.append(page.adoptNode(pristineBlurb(preface)))
  page.body.append(page.adoptNode(pristineBlurb(meta)), workskin)
  return blurbFromWorkPage(page, workId)
}

/** Build blurbs for works from their own pages. */
export interface WorkBlurbs {
  /** The works built, in the order their ids were asked for. */
  works: Work[]
  /**
   * Works whose own page answered and said no: gone, locked away from this
   * reader, or no work page at all. Nothing further will get them.
   */
  failed: string[]
  /** Of {@link failed}, the works AO3 says don't exist: deleted. */
  gone: string[]
  /**
   * AO3 was still asking us to wait when patience ran out, so the fetch stopped.
   * The works not reached are neither built nor failed — they were not tried.
   */
  blocked: boolean
}

export interface WorkBlurbOptions {
  signal?: AbortSignal
  /** Called as each work is settled, however it went. */
  onProgress?: (done: number, total: number) => void
  /** See {@link PATIENCE}. Defaults to the interactive one. */
  patience?: number
  /** Max simultaneous requests. Default 3 — polite for AO3. */
  concurrency?: number
  /** The page to ask for in place of the work's first: the whole work, say. */
  pageUrl?: (workId: string) => string
  /**
   * Hear each page that built a blurb, with the work it built, to keep more of
   * it than the blurb. Awaited; what it throws is the hearer's to report.
   */
  withPage?: (page: Document, work: Work) => Promise<void>
}

/**
 * Fetch each work's page and build its blurb, through a small pool and the same
 * shared pacing and rate-limit handling as every other bulk fetch.
 *
 * A work is only `failed` when its own page says so. A refusal stops the lot
 * (`blocked`), and a connection that simply dropped leaves that work unsettled
 * rather than written off — neither is a fact about the work.
 */
export async function fetchWorkBlurbs(ids: readonly string[], opts: WorkBlurbOptions = {}): Promise<WorkBlurbs> {
  const { signal, onProgress, patience = PATIENCE.interactive, concurrency = 3, pageUrl, withPage } = opts
  const startedAt = Date.now()
  const built = new Map<string, Work>()
  const failed: string[] = []
  const gone: string[] = []
  let next = 0
  let done = 0
  let blocked = false

  const settle = (): void => {
    done++
    onProgress?.(done, ids.length)
  }

  const worker = async (): Promise<void> => {
    while (next < ids.length && !blocked) {
      if (signal?.aborted)
        return
      const id = ids[next++]!
      let res: Response
      try {
        // `view_adult` so a Mature or Explicit work shows its page rather than
        // the content warning in front of it.
        res = await fetchWithRetry(pageUrl?.(id) ?? `https://archiveofourown.org/works/${id}?view_adult=true`, signal, patience)
      }
      catch {
        if (signal?.aborted)
          return
        settle()
        continue
      }
      if (res.status === 429) {
        blocked = true
        return
      }
      // A server error is the archive's bad moment, not the work's.
      if (res.status >= 500) {
        settle()
        continue
      }
      // A locked work sends a signed-out reader to the login page with a 200.
      const page = res.ok && !/\/users\/login/.test(res.url)
        ? new DOMParser().parseFromString(await res.text(), 'text/html')
        : null
      const blurb = page ? blurbFromWorkPage(page, id) : null
      if (blurb) {
        const work = parseWork(blurb, 0)
        // Second-best to a listing's blurb: see `decideBlurbWrite`.
        work.src = 'workPage'
        work.seenAt = startedAt
        built.set(id, work)
        await withPage?.(page!, work).catch(() => {})
      }
      else {
        failed.push(id)
      }
      if (res.status === 404)
        gone.push(id)
      settle()
    }
  }

  await Promise.all(Array.from({ length: Math.max(1, Math.min(concurrency, ids.length)) }, worker))
  if (signal?.aborted)
    throw new DOMException('Work fetch aborted', 'AbortError')

  const works = ids
    .filter(id => built.has(id))
    .map((id, index) => {
      const work = built.get(id)!
      work.markedOrder = index
      return work
    })
  return { works, failed, gone, blocked }
}

/** How a list's source fetches the works its listing didn't have. See `SearchSource.recover`. */
export interface RecoverOptions {
  signal?: AbortSignal
  /**
   * Retry the works an earlier attempt found no page for, too. A reload the
   * reader asked for does; an automatic one leaves them be.
   */
  full: boolean
  onProgress?: (done: number, total: number) => void
  patience?: number
  /** Passed to {@link fetchWorkBlurbs}. */
  pageUrl?: WorkBlurbOptions['pageUrl']
  /** Passed to {@link fetchWorkBlurbs}. */
  withPage?: WorkBlurbOptions['withPage']
}

/** What a recovery brought back. */
export interface Recovered {
  works: Work[]
  /** AO3 stopped answering before every work was tried. */
  blocked: boolean
}
