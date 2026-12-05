import type { ListRunProgress, RetryRemovalsReport } from '../../content_script/listRemovals.ts'
import type { JobView } from './jobView.ts'

import { requestRunView } from './changeImport.ts'

/**
 * Retry Failed Removals on the Marked for Later tile: its line while it runs,
 * drawn as a site export job's is, and what it came to.
 */

/** What the line says. */
export const REMOVAL_RETRY_LINE = {
  running: 'Taking works marked read off Marked for Later on AO3',
  stopping: 'Stopping…',
} as const

/** What the progress bar is called. */
export const REMOVAL_RETRY_LABEL = 'Retrying failed removals'

/** Why the menu item is off: the retry is running. */
export const REMOVALS_RUNNING = 'off while the works marked read are taken off'

/** What a run cut short leaves. */
const LEFT_FOR_NEXT_RETRY = 'The works not yet asked about stay on the list; retry again to send them.'

/** Why a retry stopped early: AO3 kept refusing. */
export const REMOVALS_RATE_LIMITED = `AO3 kept asking us to wait, so the retry stopped. ${LEFT_FOR_NEXT_RETRY}`

/** Why a retry stopped early: the reader pressed Stop. */
export const REMOVALS_STOPPED = `Stopped. ${LEFT_FOR_NEXT_RETRY}`

/** The retry's line, from its progress; idle with none running. */
export function removalRetryView(progress: ListRunProgress | null, now: number, stopping = false): JobView {
  return requestRunView(REMOVAL_RETRY_LABEL, stopping ? REMOVAL_RETRY_LINE.stopping : REMOVAL_RETRY_LINE.running, progress, now, stopping)
}

/** What a retry came to, in one line: *"8 taken off · 1 failed"*. */
export function describeRemovalReport(report: RetryRemovalsReport): string {
  if (!report.total)
    return 'Every work marked read is already off the list.'
  const plural = (n: number, one: string, many: string): string => `${n.toLocaleString()} ${n === 1 ? one : many}`
  const parts = [`${report.removed.toLocaleString()} taken off on AO3`]
  if (report.viaTab)
    parts.push(`${report.viaTab.toLocaleString()} through an AO3 tab`)
  if (report.local)
    parts.push(`${plural(report.local, 'deleted work', 'deleted works')} taken off here only`)
  if (report.failed.length)
    parts.push(`${report.failed.length.toLocaleString()} failed`)
  if (report.held)
    parts.push(`${report.held.toLocaleString()} not sent`)
  return parts.join(' · ')
}
