import type { ArchiveForm, ListRemoval } from '#common'
import type { ArchiveRefusal, WaitReason } from '#content_script/archiveFetch.js'

import { ARCHIVE_UNAVAILABLE, cache, NO_READER, options, packIds, planRetryRemovals, readWorkIds, removalForm, unpackIds, unpackOrderedIds } from '#common'
import { askWithRetry, onArchiveWait, WAIT_BUDGET } from '#content_script/archiveFetch.js'
import { markedForLaterKey } from '#content_script/markedForLaterCopy.js'
import { archiveAnswers, MarkRequestError, NOT_SIGNED_IN, submitForm, submitFormViaTab } from '#content_script/markForLater.js'
import { takeFromSnapshot } from '#content_script/searchView/cache.js'
import { readDeletedWorks } from '#content_script/searchView/deletedWorks.js'

/**
 * Taking works off the reader's Marked for Later list on AO3 in bulk, from a
 * page that isn't on AO3: the requests a change file's imported read marks owe
 * ({@link file://./siteExport/importChanges.ts}), and Retry Failed Removals,
 * which asks again about every work still on the list that carries a read mark.
 *
 * A read mark is this device's alone and is set at once; taking the work off
 * the list is AO3's, and a request that failed — or one AO3 answered as though
 * it had worked while it was down — leaves the two out of step. The retry works
 * from what is stored rather than from a record of what failed, so it puts
 * right whatever left them so.
 */

/**
 * How many requests may fail in a row before the rest are left for another
 * day. A signed-out reader would otherwise send AO3 one doomed request per
 * work, and the works are better left where they are than turned into a log of
 * failures.
 */
const ARCHIVE_GIVE_UP = 3

/**
 * How long one work's request may spend waiting out AO3's 429s before the rest
 * of the run is left.
 *
 * Per work rather than per run: each work that gets through shows AO3 taking
 * requests again, so a long run refused now and then carries on for as long as
 * it makes progress, and only a refusal that outlasts this ends it. The budget
 * of a run a reader is watching, since they are: the page counts every wait
 * down.
 */
export const REFUSAL_PATIENCE = WAIT_BUDGET.interactive

/** How far a run of requests has got, as the page draws it. */
export interface ListRunProgress {
  /** Works AO3 has been asked about and given an answer for, taken or not. */
  done: number
  /** Works AO3 is to be asked about in this run. */
  total: number
  /** While the requests sit out a pause: when it ends, in epoch ms by the pacing's clock. */
  waitingUntil: number | null
  /** And which kind of pause it is. */
  waitReason: WaitReason | null
}

/** What a run of requests came to, act by act. */
export interface ListRunOutcome<A> {
  sent: A[]
  failed: { act: A, reason: string }[]
  /** Acts never attempted — held back by the reader, or left once the run stopped. */
  held: A[]
  /** How many of {@link sent} an AO3 tab had to make the request for. */
  viaTab: number
  /**
   * What ended the run before every work was asked about: AO3 still refusing
   * after {@link REFUSAL_PATIENCE}, or the reader's Stop. Null otherwise — a
   * run of failures is told by its failures.
   */
  cutShort: 'refused' | 'reader' | null
}

export interface ListRunHooks<A> {
  /** Hears how far the run has got: as it starts, after every work, and as each pause begins and ends. */
  onProgress?: (progress: ListRunProgress) => void
  /** Hears each act AO3 took, with every act not yet taken: the ones that failed, and the ones still to ask. */
  onSent?: (act: A, untaken: A[]) => Promise<void>
  /** The reader's Stop: once it aborts, AO3 is asked about nothing more. */
  signal?: AbortSignal
}

/** What asking for one work came to: whether an AO3 tab made the request, or the error it ended in. */
type Attempt = { viaTab: boolean } | { error: unknown }

/** The 429 an attempt ended in, and what it said about waiting; null for any other answer. */
function refusalOf(attempt: Attempt): ArchiveRefusal | null {
  return 'error' in attempt && attempt.error instanceof MarkRequestError && attempt.error.status === 429
    ? { retryAfter: attempt.error.retryAfter }
    : null
}

/**
 * Post each act's form to AO3 ({@link formOf}), one at a time.
 *
 * Sequential rather than pooled, and paced like any bulk run of requests to
 * AO3: a queue of one is the politest shape there is. A 429 is waited out and
 * the same work asked again; one that outlasts {@link REFUSAL_PATIENCE} stops
 * the run, and so does a run of failures — see {@link ARCHIVE_GIVE_UP} — and
 * the reader's Stop, which is heard between works and during any wait. A
 * request already out when Stop comes is let finish, since AO3 may have done
 * it, and counted for what it came to.
 *
 * The run *learns*: once an AO3 tab has done what this page could not, every
 * work after it goes the same way. The direct request having been refused once
 * is enough to know it will be refused again, and re-proving that per work would
 * double the requests AO3 sees for no benefit to anyone.
 */
export async function runListRequests<A>(acts: readonly A[], formOf: (act: A) => ArchiveForm, hooks: ListRunHooks<A> = {}): Promise<ListRunOutcome<A>> {
  const sent: A[] = []
  const failed: ListRunOutcome<A>['failed'] = []
  let consecutive = 0
  let viaTab = 0
  /** Set once a tab has succeeded where this page was refused. */
  let delegating = false

  let progress: ListRunProgress = { done: 0, total: acts.length, waitingUntil: null, waitReason: null }
  const report = (next: Partial<ListRunProgress>): void => {
    progress = { ...progress, ...next }
    hooks.onProgress?.(progress)
  }
  const stop = (position: number, cutShort: ListRunOutcome<A>['cutShort']): ListRunOutcome<A> => ({ sent, failed, held: acts.slice(position), viaTab, cutShort })
  const { signal } = hooks

  report({})
  const unwatch = onArchiveWait((until, reason) => report({ waitingUntil: until || null, waitReason: until ? reason : null }))
  try {
    for (const [position, act] of acts.entries()) {
      if (signal?.aborted)
        return stop(position, 'reader')
      let attempt: Attempt
      try {
        attempt = await askWithRetry<Attempt>(
          () => postForm(formOf(act), delegating).then(byTab => ({ viaTab: byTab }), (error: unknown) => ({ error })),
          refusalOf,
          signal,
          REFUSAL_PATIENCE,
        )
      }
      catch (error) {
        if (signal?.aborted)
          return stop(position, 'reader')
        throw error
      }
      if (refusalOf(attempt))
        return stop(position, signal?.aborted ? 'reader' : 'refused')

      if ('error' in attempt) {
        failed.push({ act, reason: attempt.error instanceof Error ? attempt.error.message : String(attempt.error) })
        report({ done: position + 1 })
        if (++consecutive >= ARCHIVE_GIVE_UP)
          return stop(position + 1, null)
        continue
      }

      if (attempt.viaTab) {
        delegating = true
        viaTab++
      }
      sent.push(act)
      consecutive = 0
      await hooks.onSent?.(act, [...failed.map(entry => entry.act), ...acts.slice(position + 1)])
      report({ done: position + 1 })
    }
    return stop(acts.length, null)
  }
  finally {
    unwatch()
  }
}

/**
 * One form posted, and whether an AO3 tab is what posted it.
 *
 * Throws what the reader is told, so the message on the way out has to be one
 * they can act on — which is why {@link file://./markForLater.ts} words its
 * "no tab" cases as instructions rather than as diagnoses.
 */
async function postForm(form: ArchiveForm, delegating: boolean): Promise<boolean> {
  if (delegating) {
    await submitFormViaTab(form)
    return true
  }
  try {
    await submitForm(form)
    return false
  }
  catch (error) {
    if (!worthDelegating(error))
      throw error
    if (!(error instanceof MarkRequestError) && !await archiveAnswers())
      throw new Error(ARCHIVE_UNAVAILABLE)
    await submitFormViaTab(form)
    return true
  }
}

/**
 * Whether a failed request is the kind a different origin could get past.
 *
 * Two answers are the archive talking about the *request rate* or about itself
 * rather than about who asked — a 429 and a 5xx — and re-asking through a tab
 * would only be the same request again from a machine AO3 has already told to
 * wait. Everything else is worth one more try from a page that is genuinely on
 * AO3: a refusal it can explain (403, 422) because the POST arrived without an
 * `Origin`, and a request that never got an answer at all, which is what an
 * extension origin losing its privilege would look like from in here — unless
 * AO3 is answering nobody, which {@link postForm} asks before it delegates.
 *
 * The third is {@link NOT_SIGNED_IN}, and it is not worth delegating either:
 * every AO3 tab in this browser shares the session that isn't there, so asking
 * one would spend a tab to be told the same thing.
 */
function worthDelegating(error: unknown): boolean {
  if (error instanceof MarkRequestError)
    return error.status !== 429 && error.status !== NOT_SIGNED_IN && error.status < 500
  return true
}

/** The key the reader's Marked for Later list is stored under, whatever case its page named them in; null while none is stored. */
async function storedListKey(userId: string): Promise<string | null> {
  const wanted = markedForLaterKey(userId).toLowerCase()
  return Object.keys(await cache.get('searchLists')).find(key => key.toLowerCase() === wanted) ?? null
}

/**
 * Let works AO3 took off `userId`'s Marked for Later list go here too: off the
 * saved-work index, and off the stored copy of the list, so its view agrees.
 *
 * The index's `updatedAt` stays where it was: this is a correction to a read
 * of the list, not a new one, and dating it now would make the rest of the
 * index look fresher than it is. It is read again rather than taken from an
 * earlier copy, since a read of the list may have landed meanwhile.
 */
export async function noteTakenOff(userId: string, ids: readonly string[]): Promise<void> {
  if (!ids.length)
    return
  const { markedForLater: index } = await cache.get(['markedForLater'])
  if (index.userId && index.userId === userId.toLowerCase()) {
    const kept = unpackIds(index.ids)
    const before = kept.size
    for (const id of ids)
      kept.delete(id)
    if (kept.size !== before)
      await cache.set({ markedForLater: { ...index, ids: packIds(kept) } })
  }
  const key = await storedListKey(userId)
  if (key)
    await takeFromSnapshot(key, ids)
}

/**
 * The works Retry Failed Removals would take off, and how
 * ({@link planRetryRemovals}): every work this device has on the reader's list
 * — on its stored copy, or on the saved-work index — that carries a read mark.
 * Empty while the reader isn't known.
 */
export async function pendingRemovals(): Promise<ListRemoval[]> {
  const [user, workMarks] = await Promise.all([options.get('user'), options.get('workMarks')])
  const userId = user.userId
  if (!userId)
    return []
  // A stored option may lack its mark table, and then nothing is marked read.
  const marks: typeof workMarks.marks | undefined = workMarks.marks
  const read = marks ? readWorkIds(workMarks) : new Set<string>()
  if (!read.size)
    return []

  const listed = new Set<string>()
  const key = await storedListKey(userId)
  const { searchLists, markedForLater } = await cache.get(['searchLists', 'markedForLater'])
  const copy = key ? searchLists[key] : undefined
  if (copy && typeof copy.ids === 'string') {
    for (const id of unpackOrderedIds(copy.ids))
      listed.add(id)
  }
  if (markedForLater.userId && markedForLater.userId === userId.toLowerCase()) {
    for (const id of unpackIds(markedForLater.ids))
      listed.add(id)
  }
  return planRetryRemovals([...listed], read, await readDeletedWorks())
}

/** What Retry Failed Removals came to. */
export interface RetryRemovalsReport {
  /** Works it set out to take off. */
  total: number
  /** Works AO3 took off. */
  removed: number
  /** Works AO3 deleted, with no history entry to ask about, taken off this device alone. */
  local: number
  /** Works AO3 would not take off, and why. */
  failed: { workId: string, reason: string }[]
  /** Works not asked about, because the run stopped first. */
  held: number
  /** Whether the run stopped because AO3 was still asking us to wait after {@link REFUSAL_PATIENCE}. */
  rateLimited: boolean
  /** Whether the reader stopped the run. */
  stopped: boolean
  /** How many of {@link removed} AO3 would only take from one of its own pages. */
  viaTab: number
}

export interface RetryRemovalsOptions {
  onProgress?: (progress: ListRunProgress) => void
  signal?: AbortSignal
}

/**
 * Take every work on the reader's Marked for Later list that carries a read
 * mark off it again ({@link pendingRemovals}): off AO3, then off this device as
 * AO3 takes each. Works with nothing on AO3 to ask about come off at once.
 *
 * Throws {@link NO_READER} while the reader isn't known.
 */
export async function retryRemovals(opts: RetryRemovalsOptions = {}): Promise<RetryRemovalsReport> {
  const userId = (await options.get('user')).userId
  if (!userId)
    throw new Error(NO_READER)

  const plan = await pendingRemovals()
  const local = plan.filter(removal => !removalForm(removal, userId))
  const asked = plan.filter(removal => removalForm(removal, userId))
  await noteTakenOff(userId, local.map(removal => removal.workId))

  const outcome = await runListRequests(asked, removal => removalForm(removal, userId)!, {
    onProgress: opts.onProgress,
    onSent: removal => noteTakenOff(userId, [removal.workId]),
    signal: opts.signal,
  })

  return {
    total: plan.length,
    removed: outcome.sent.length,
    local: local.length,
    failed: outcome.failed.map(entry => ({ workId: entry.act.workId, reason: entry.reason })),
    held: outcome.held.length,
    rateLimited: outcome.cutShort === 'refused',
    stopped: outcome.cutShort === 'reader',
    viaTab: outcome.viaTab,
  }
}
