import type { Options } from '#common'

import { api, followImpersonateUserRequests, isExtensionContextValid, logBanner, logger, options, toast } from '#common'

import type { RunProgress } from './runProgress.ts'
import type { Unit, UnitClass } from './Unit.ts'

import { pruneDetachedTriggers, setMenusEnabled } from './contextTrigger.tsx'
import { applyDarkSkin, applyRememberedDarkSkin } from './darkSkin.ts'
import { readListLinks } from './lists/openLink.ts'
import { serveListForms } from './markForLater.ts'
import { applyOptions, pageOptions } from './pageOptions.ts'
import { captureSearchBaseline, installPendingSearch } from './pendingSearch.ts'
import { changedKeys, handOutMarks, planRun, separateMarks } from './runPlan.ts'
import { NO_RUNS, runAsked, runFinished, runProgressMarks, runStarted } from './runProgress.ts'
import { createRunQueue } from './runQueue.ts'
import { closeSearchView, detachSearchView, patchSearchViewMarks, reattachSearchView, searchViewOpener } from './searchView/host.tsx'
import { captureLivePage } from './searchView/livePage.ts'
import { applySurfaceTheme } from './theme.ts'
import { sweepOwned, unitFacts } from './Unit.ts'
import { UNITS } from './units/index.ts'
import { getTag } from './utils.tsx'
import { workPageRedirect } from './workPageRedirect.ts'

logBanner()

const impersonationFollowed = followImpersonateUserRequests()

/** What the planner knows of each unit, in registry order. */
const FACTS = UNITS.map(unitFacts)

/**
 * The units whose `ready()` their last run called, by name: what a `clean()` has
 * to take down, and what a mark set or cleared is shown on without a re-run.
 */
const drawn = new Map<string, Unit<any>>()

/** Takes down what `units` drew, and the nodes each stamped as its own. */
async function clean(units: readonly UnitClass[]) {
  logger.info('Cleaning up...')

  await Promise.all(units.map(u => u.clean()))
  for (const U of units)
    sweepOwned(U.name)
}

let progress: RunProgress = NO_RUNS

/** The page's address has been weighed against the work page defaults ({@link workPageRedirect}). */
let redirectChecked = false

/** Move the page's run progress on, and say where it stands on `<html>` ({@link runProgressMarks}). */
function stepProgress(step: (progress: RunProgress) => RunProgress): void {
  progress = step(progress)
  const html = document.documentElement
  if (!html)
    return
  const { runs, busy } = runProgressMarks(progress)
  if (runs !== null)
    html.dataset.ao3eRuns = runs
  if (busy)
    html.dataset.ao3eBusy = ''
  else
    delete html.dataset.ao3eBusy
}

/**
 * The option changes heard since the last run started: each key, with its value
 * from before the first of them. The value stored now is read as the run starts.
 */
interface Batch {
  previous: Partial<Options>
}

/** `more` folded into `into`, keeping each key's earliest previous value. */
function mergeBatches(into: Batch, more: Batch): Batch {
  return { previous: { ...more.previous, ...into.previous } }
}

/** Whether the page options have been read once: the first run has nothing on the page to clean. */
let loaded = false

/** {@link run}, with the page's run progress kept around it. */
async function runTracked(batch: Batch): Promise<void> {
  stepProgress(runStarted)
  try {
    await run(batch)
  }
  finally {
    stepProgress(runFinished)
  }
}

async function run(batch: Batch) {
  // Bail before touching the page if the extension was reloaded, updated, or
  // disabled under this tab. Storage answers from defaults once that happens
  // (see `#common/extensionContext`), so re-running here would re-render every
  // unit with default settings — silently undoing the reader's filters on a page
  // that looked fine a moment ago. Leaving the page as-is is the honest option;
  // a reload reconnects it.
  if (!isExtensionContextValid()) {
    logger.warn('Extension context is gone (reloaded or updated) — leaving this page as it is. Reload to reconnect.')
    return
  }

  const next = await options.get()
  const { changed, marks } = loaded
    ? separateMarks(changedKeys(batch.previous, next), batch.previous, next)
    : { changed: null, marks: null }
  loaded = true
  applyOptions(next)
  const opts = pageOptions()
  // Once per page, as it opens: an options change made while reading a work
  // leaves the reader where they are.
  if (!redirectChecked) {
    redirectChecked = true
    const target = workPageRedirect(location.href, { fullWork: opts.showFullWork, comments: opts.showComments })
    if (target) {
      location.replace(target)
      return
    }
  }
  // Before any unit can ask AO3 for anything.
  await impersonationFollowed
  // Before waiting on the page, so a skin switched on since the last page still
  // lands ahead of the first paint if it can. Every re-run passes through here,
  // which is what makes the switch work without a reload.
  applyDarkSkin(opts.darkSkin)
  // Seed the context-menu enable flag before any unit decorates the page.
  setMenusEnabled(opts.contextMenusEnabled)
  // Before any unit is built: a list's own link can switch on the unit that
  // opens its view. A no-op on every run after the first.
  readListLinks(opts)
  const plan = planRun(changed, FACTS, marks)
  const chosen = UNITS.filter(U => plan.units.includes(U.name))
  logger.info('Changed options:', changed && [...changed], 'Marks changed on:', marks, 'Re-running:', plan.units)
  const units = chosen.map(U => new U(opts))
  const enabled = units.filter(u => u.enabled)

  logger.info('Enabled units:', enabled.map(u => u.name))

  try {
    if (document.readyState !== 'loading') {
      // A search view is out of reach of the cleans and the readies: its unit
      // draws it again when the change reaches it.
      detachSearchView()
      await clean(chosen.filter(U => drawn.has(U.name)))
    }
    else {
      await waitForReady()
    }

    // The floating-surface palette. Our menu/popover/toast are drawn entirely by
    // us, so they have to be told which skin they're sitting on — and that reads
    // the body's computed background, so it can only be measured once the body
    // exists and AO3's stylesheet has applied. Hence here, not at the top of the
    // run: at `document_start` there is no body to sample.
    applySurfaceTheme(opts.theme?.chosen)

    // Before any unit fills the filter form in: what it says now is the search the
    // listing on screen came from. A no-op on every run after the first.
    captureSearchBaseline()
    // Likewise the page as AO3 served it, for a view reading the listing it is
    // a page of.
    captureLivePage()

    for (const U of chosen)
      drawn.delete(U.name)
    for (const u of enabled)
      drawn.set(u.name, u)
    await Promise.all(enabled.map(u => u.ready()))
  }
  finally {
    // A view, or one on its way, whose unit this run switched off goes, and the
    // listing comes back.
    const opener = searchViewOpener()
    if (opener && chosen.some(U => U.name === opener) && !enabled.some(u => u.name === opener))
      closeSearchView()
    reattachSearchView()
    // With the page whole again, so that pruning keeps the menus of a view the
    // run took out of it. Even after a unit failed: nothing re-runs for a mark.
    if (plan.marks)
      showMarks(new Set(plan.marks), plan.units)
  }
}

/** Show the marks of `works` changed on what the run didn't draw again. */
function showMarks(works: ReadonlySet<string>, rerun: readonly string[]): void {
  handOutMarks(works, drawn, rerun, (name, error) => logger.error(`${name} could not show a mark`, error))
  // A view whose unit this run re-ran is already drawn under the marks now.
  const opener = searchViewOpener()
  if (!opener || !rerun.includes(opener)) {
    try {
      patchSearchViewMarks(works)
    }
    catch (error) {
      logger.error('The search view could not show a mark', error)
    }
  }
  // What the patches drew over took its menus with it.
  pruneDetachedTriggers()
}

function waitForReady(): Promise<void> {
  return new Promise((resolve) => {
    document.addEventListener('DOMContentLoaded', () => resolve())
  })
}

const runs = createRunQueue<Batch>({
  delay: 500,
  run: runTracked,
  merge: mergeBatches,
  empty: () => ({ previous: {} }),
  onError: err => logger.error(err),
})

options.addListener((_changes, previous) => {
  logger.info('Options have changed, reloading.')
  stepProgress(runAsked)
  runs.ask({ previous })
})

api.getTag.addListener(async (linkUrl) => {
  return getTag(linkUrl)
})

api.toast.addListener(async (...args) => {
  toast(...args)
})

// The dark skin, if the last page had it: the options aren't read yet, and it
// has to be in place before the first paint.
applyRememberedDarkSkin()

// Make a Marked for Later request on behalf of a page that is not on AO3. The
// archive-side half of replaying a site export's changes normally runs straight
// from the options page; this is where it goes if AO3 ever stops accepting a
// POST that arrives with no `Origin` and no `Referer`. See
// {@link file://./markForLater.ts} for who asks and when.
serveListForms()

// The "your search filters changed" prompt and its Ctrl/⌘+Enter shortcut.
installPendingSearch()

runs.start()
