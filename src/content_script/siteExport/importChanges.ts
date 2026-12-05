import type { ListRunOutcome, ListRunProgress } from '#content_script/listRemovals.js'

import { cache, markForm, options, unpackIds } from '#common'
import { noteTakenOff, runListRequests } from '#content_script/listRemovals.js'

import type { ArchiveAct, ReplaySkip } from './replay.ts'

import { parseChangeExport } from './changeOps.ts'
import { replayChanges } from './replay.ts'

/**
 * Take a file of changes made inside a site export and put them back.
 *
 * The impure half of the round trip — {@link file://./replay.ts} decides what
 * each op means and this commits it, the same split
 * {@link file://./exportSite.ts} and {@link file://./payload.ts} keep on the way
 * out. What it touches: the mark table (one write, not one per op), the ledger
 * of applied op ids, the requests still owed to AO3, the Marked for Later index
 * and stored copy, and — for the one op with a half only the archive can do — AO3 itself.
 *
 * **The two halves are recorded apart.** An op goes into the ledger as soon as
 * its mark is in the table, so no later import applies it again over a change
 * made by hand since. A `markAsRead` whose request to AO3 failed, or that the
 * reader chose not to send, is kept as an act owed instead, and every import
 * after it tries again — for each work the table still has marked read by then.
 *
 * **The local half goes down before AO3 is asked anything.** The table, the
 * ledger, and every request AO3 is about to be sent — recorded as owed — are
 * written first, and each work leaves the owed list as AO3 takes it. Telling
 * the archive can run for many minutes, and neither a mark the reader makes in
 * the meantime nor a page closed halfway through may cost them what the file
 * held.
 *
 * **Being asked to slow down is waited out.** Each request goes through the
 * pause every request to AO3 shares ({@link file://./../archiveFetch.ts}), so a
 * 429 is sat out and the same work asked again, with the page counting the
 * wait down ({@link ImportChangesOptions.onProgress}); only a refusal that
 * outlasts the run's patience stops it, leaving the rest owed. The runner is
 * shared with Retry Failed Removals ({@link file://./../listRemovals.ts}).
 *
 * **The reader can stop it** ({@link ImportChangesOptions.signal}). A request
 * already out is let finish, since AO3 may have done it, and counted for what
 * it came to; a wait is cut short, nothing after is asked, and the rest stay
 * owed exactly as a run AO3 stopped leaves them.
 *
 * **Nothing is merged silently.** Every op lands in one of five buckets —
 * applied, already applied, unreadable, skipped, or refused by the archive — and
 * the report carries the last two per work, because those are the ones a reader
 * may want to do something about.
 *
 * **The archive half has a second way to happen.** A POST from this page carries
 * no `Origin` and no `Referer`, which AO3 was measured to accept but is under no
 * obligation to go on accepting. Where it is turned down, one of the reader's
 * open AO3 tabs is asked to make the request instead
 * ({@link file://./../markForLater.ts}), and the run stays with the tab once one
 * has worked. It is a fallback and not the path: a tab is something the reader
 * has to have open, and asking for one when nothing needs it would make an
 * import fussier than it is.
 */

/**
 * Op ids kept in the ledger. Ids are 36 bytes and a year of heavy marking is
 * some thousands of them, so the cap is generous; what it protects against is a
 * cache row growing without limit forever. Trimming loses only the promise that
 * a *very* old file re-imported changes nothing — and re-applying an old op is a
 * no-op against a table that already has it.
 */
const LEDGER_LIMIT = 20_000

/**
 * How far an import has got, as the page draws it: applying the file's marks,
 * then telling AO3 about the works marked read, one at a time.
 */
export interface ChangeImportProgress extends ListRunProgress {
  step: 'applying' | 'archive'
}

export interface ChangeImportReport {
  /** Which list the reader was in when they made these. */
  sourceId: string
  exportedAt: number
  /** Ops in the file, readable or not. */
  total: number
  applied: number
  /** Ops this extension had already honoured — a second import of one file. */
  duplicates: number
  /** Entries that were not ops at all. */
  unreadable: number
  skipped: ReplaySkip[]
  /** Works taken off Marked for Later on AO3. */
  toldArchive: number
  /**
   * How many of those AO3 would only take from one of its own pages.
   *
   * Zero on a healthy import, and worth saying when it isn't: it is the only
   * sign the reader gets that this round trip now depends on their having an AO3
   * tab open, and so on why the next import might refuse without one.
   */
  viaTab: number
  /** Works AO3 could not be told about; their requests stay owed. */
  archiveFailed: ReplaySkip[]
  /** Works AO3 was not told about — at the reader's choice, or because the run stopped first; their requests stay owed. */
  archiveHeld: number
  /** Whether the run stopped because AO3 was still asking us to wait after the run's patience. */
  rateLimited: boolean
  /** Whether the reader stopped the run before AO3 had been asked about every work. */
  stopped: boolean
}

export interface ImportChangesOptions {
  /**
   * Whether to carry out the half of a `markAsRead` that only AO3 can do.
   *
   * Off is offered because it is the one part of an import that reaches outside
   * this device and changes something on the reader's account. Held requests
   * are kept as owed, so choosing it defers them rather than dropping them.
   */
  tellArchive: boolean
  /** Hears how far the import has got: as it starts, after every work AO3 is asked about, and as each pause begins and ends. */
  onProgress?: (progress: ChangeImportProgress) => void
  /** The reader's Stop: once it aborts, AO3 is asked about nothing more. */
  signal?: AbortSignal
}

export async function importChanges(text: string, opts: ImportChangesOptions): Promise<ChangeImportReport> {
  opts.onProgress?.({ step: 'applying', done: 0, total: 0, waitingUntil: null, waitReason: null })
  const { file, unreadable } = parseChangeExport(text)

  const [workMarks, user, stored] = await Promise.all([
    options.get('workMarks'),
    options.get('user'),
    cache.get(['appliedChangeOps', 'owedArchiveActs', 'markedForLater']),
  ])

  // The index is kept per account — someone else's ids would be nonsense here —
  // so it is read only where this device knows whose it is and agrees.
  const index = stored.markedForLater
  const mine = !!index.userId && index.userId === (user.userId ?? '').toLowerCase()
  const listedIds = mine ? unpackIds(index.ids) : null

  const result = replayChanges(file.ops, {
    marks: workMarks.marks,
    applied: new Set(stored.appliedChangeOps),
    owed: stored.owedArchiveActs,
    listed: listedIds && index.updatedAt ? { ids: listedIds, updatedAt: index.updatedAt } : null,
  })

  // The table first: it is what the reader will look at, and it is the half that
  // is true whatever the archive said.
  if (result.marks !== workMarks.marks)
    await options.set({ workMarks: { ...workMarks, marks: result.marks } })
  if (result.applied.length)
    await cache.set({ appliedChangeOps: [...stored.appliedChangeOps, ...result.applied].slice(-LEDGER_LIMIT) })
  if (!sameActs(result.archive, stored.owedArchiveActs))
    await cache.set({ owedArchiveActs: result.archive })

  const archive: ListRunOutcome<ArchiveAct> = opts.tellArchive && result.archive.length
    ? await runListRequests(result.archive, act => markForm(act.workId, false), {
        onProgress: progress => opts.onProgress?.({ step: 'archive', ...progress }),
        // Each work leaves the owed list as AO3 takes it.
        onSent: (_act, untaken) => cache.set({ owedArchiveActs: untaken }),
        signal: opts.signal,
      })
    : { sent: [], failed: [], held: result.archive, viaTab: 0, cutShort: null }

  // A work AO3 has just been told about is off that list, so neither the index
  // that draws the saved indicator nor the list's stored copy should go on
  // claiming it is on it.
  if (user.userId)
    await noteTakenOff(user.userId, archive.sent.map(act => act.workId))

  return {
    sourceId: file.sourceId,
    exportedAt: file.exportedAt,
    total: file.ops.length + unreadable,
    applied: result.applied.length,
    duplicates: result.duplicates,
    unreadable,
    skipped: result.skipped,
    toldArchive: archive.sent.length,
    viaTab: archive.viaTab,
    archiveFailed: archive.failed.map(entry => ({ workId: entry.act.workId, reason: entry.reason })),
    archiveHeld: archive.held.length,
    rateLimited: archive.cutShort === 'refused',
    stopped: archive.cutShort === 'reader',
  }
}

/** Whether two lists of acts are the same requests in the same order: an owed list that needs no rewriting. */
function sameActs(a: readonly ArchiveAct[], b: readonly ArchiveAct[]): boolean {
  return a.length === b.length && a.every((act, i) => act.opId === b[i]!.opId && act.workId === b[i]!.workId)
}
