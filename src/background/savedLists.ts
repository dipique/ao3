import { createLogger, createSavedListsReconciler, lists, misses, moveKeys, options, planDateFilterSplit, planListingRefile, refiledJob, savedListsWrite, settleKeys, SITE_EXPORT_JOB_KEY, splitDateFilter } from '#common'

const logger = createLogger('SavedLists')

/**
 * The background's half of saved lists: the planner, run against what storage
 * holds now, one run at a time, writing back only what it changed
 * ({@link createSavedListsReconciler}). It is the migration — run by
 * `migrate()` on every install, update and import — and the reconciliation that
 * keeps the records in step with the synced entries and the stored lists
 * ({@link watchSavedLists}). The sync engine runs it too, just before it
 * applies a pull.
 */
export const reconcileSavedLists = createSavedListsReconciler({
  async read() {
    const [{ trackedLists, savedLists }, searchLists] = await Promise.all([
      options.get(['trackedLists', 'savedLists']),
      lists.readAll(),
    ])
    return { trackedLists, savedLists, searchLists }
  },
  write: update => options.set(update),
})

/**
 * Refile what was kept under an address a listing's key no longer gives
 * ({@link planListingRefile}): each copy goes to its listing's address with
 * what it failed to find, a stopped site export job on it follows it, and lists
 * that are one search now are made one. Run by `migrate()`; running it again
 * changes nothing.
 *
 * Each store is changed in calls of its own, so a run can stop with some
 * changed and some not. The plan reads what such a stop left as work still to
 * do, from the keys everything else is kept under, and the next run does it.
 *
 * The job is read again once the lists have moved, and only the key it names
 * is changed: a page may have written it meanwhile.
 */
export async function refileListings(): Promise<void> {
  const [{ trackedLists, savedLists }, stored, missed, held] = await Promise.all([
    options.get(['trackedLists', 'savedLists']),
    lists.readAll(),
    misses.ids(),
    browser.storage.local.get(SITE_EXPORT_JOB_KEY),
  ])
  const state = { tracked: trackedLists, saved: savedLists }
  const job = held[SITE_EXPORT_JOB_KEY]
  const plan = planListingRefile(state, stored, typeof job?.cacheKey === 'string' ? [...missed, job.cacheKey] : missed)
  const refiled = [...plan.moves, ...plan.settled]

  if (refiled.length) {
    const refile = <T>(all: { [key: string]: T }): { [key: string]: T } => settleKeys(moveKeys(all, plan.moves), plan.settled)
    await lists.rewrite(refile)
    await misses.rewrite(refile)
    const { [SITE_EXPORT_JOB_KEY]: latest } = await browser.storage.local.get(SITE_EXPORT_JOB_KEY)
    const followed = refiledJob(latest, refiled)
    if (followed !== latest)
      await browser.storage.local.set({ [SITE_EXPORT_JOB_KEY]: followed })
  }

  const update = savedListsWrite(state, plan.state)
  if (Object.keys(update).length)
    await options.set(update)
}

/**
 * Move each filtered listing's date filter out of its copy's stored address,
 * and out of a stopped site export job's ({@link planDateFilterSplit},
 * {@link splitDateFilter}), so a refresh, and a resumed job's, reads the whole
 * listing. Run by `migrate()`; running it again changes nothing.
 */
export async function splitDateFilters(): Promise<void> {
  await lists.rewrite(planDateFilterSplit)

  const job = (await browser.storage.local.get(SITE_EXPORT_JOB_KEY))[SITE_EXPORT_JOB_KEY]
  const descriptor = splitDateFilter(job?.descriptor)
  if (descriptor !== job?.descriptor)
    await browser.storage.local.set({ [SITE_EXPORT_JOB_KEY]: { ...job, descriptor } })
}

/**
 * Run the planner whenever the synced entries or the stored lists change —
 * which a pull, a restore, an import, the floating toolbar and a search view
 * all do — once `ready` says this background is the build on disk. Registered
 * as the background starts, so no change that wakes it is missed.
 */
export function watchSavedLists(ready: Promise<boolean>): void {
  browser.storage.onChanged.addListener((changes, areaName) => {
    if (areaName !== 'local' || !('option.trackedLists' in changes || lists.changes(changes).size))
      return
    void ready
      .then(isCurrent => (isCurrent ? reconcileSavedLists() : undefined))
      .catch(error => logger.error('Could not bring the saved lists into step.', error))
  })
}
