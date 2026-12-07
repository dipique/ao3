import MdiBookOpenPageVariant from '~icons/mdi/book-open-page-variant.jsx'
import MdiCalendarClock from '~icons/mdi/calendar-clock.jsx'
import MdiClockCheck from '~icons/mdi/clock-check.jsx'
import MdiClockPlusOutline from '~icons/mdi/clock-plus-outline.jsx'
import MdiFastForward from '~icons/mdi/fast-forward.jsx'

import type { MarkGridChange, MarkId, WorkMarks, WorkProgress } from '#common'
import type { MenuItem } from '#content_script/contextMenu.js'

import { cache, describeProgress, entityIdFromURL, entityKey, findExactRule, getArchiveLink, listRemoval, localMarkIds, markChangesMessage, markClears, markDescription, markGroup, markItems, markLabel, markRoot, markTracksProgress, offeredMarkIds, offersMarkForLater, options, parseUser, progressFor, progressMarkIds, READ_MARK, readiness, readinessColor, removalForm, ruleBehavior, ruleIndicatorBehavior, ruleTargetColor, SAVED_MARK, toast, todayEpochDays, toShortId } from '#common'
import { fetchArchiveDocument } from '#content_script/archiveDoc.ts'
import { readChapterCounts } from '#content_script/blurb.js'
import { lastFloatingPoint } from '#content_script/contextMenu.js'
import {
  attachMenuTrigger,
  borrowMenuTrigger,
  buildIndicators,
  clearMenuTriggers,
  existingIndicator,
  type IndicatorState,
  markIndicatorState,
  standardLinkItems,
} from '#content_script/contextTrigger.js'
import { linkedTo } from '#content_script/lists/openLink.ts'
import { ownMarkedForLaterPage, putOnMarkedForLater } from '#content_script/markedForLaterCopy.ts'
import { loadMarkedForLaterIndex, noteMarkedForLater, onSavedChange, savedFromIndex } from '#content_script/markedForLaterIndex.js'
import { MarkRequestError, NOT_SIGNED_IN, submitForm, submitMark } from '#content_script/markForLater.js'
import { buildMarkForLaterButton } from '#content_script/markForLaterButton.tsx'
import { retireMarkGridHost, setMarkGridHost } from '#content_script/markGrid.tsx'
import { markIcon } from '#content_script/markIcons.js'
import { openProgressEditor } from '#content_script/progressEditor.js'
import { ruleBehaviorItems } from '#content_script/ruleMenuItems.js'
import { refreshIntervalMs } from '#content_script/searchView/freshness.ts'
import { unitReading } from '#content_script/Unit.js'
import { pressToUnsaveOnly } from '#content_script/units/CaptureMarkButtons.ts'
import { applyMark, applyMarkGroup, applyMarkMove, applyMarkProgress } from '#content_script/workMarks.js'
import { workPageId, workPageTitle } from '#content_script/workPage.ts'
import React from '#dom'

/**
 * A decorated work/series entity and the indicator currently shown after it.
 * `link` is usually the blurb/series link, but on an individual work page it's the
 * bare `<h2>` title (not a link) — see {@link workPageTitle}.
 */
interface EntityEntry {
  link: HTMLElement
  id: string
  indicator: HTMLElement | null
  /**
   * Where the indicator goes when it doesn't sit with `link`: right after this
   * element. The menu is still `link`'s, and `link` isn't made a trigger again.
   */
  after?: HTMLElement
  /** The one-click Mark for later button beside the title, while one is offered. */
  button?: HTMLButtonElement | null
}

/** One entity to decorate, as {@link FilterEntityToolbar.links} finds it. */
interface EntityLink {
  id: string
  link: HTMLElement
  clickToOpen?: boolean
  after?: HTMLElement
}

// ---------------------------------------------------------------------------
// Mark for later (works only). Session-scoped per work, shared across every
// blurb showing the same work, and folded into the work menu. The state can't be
// read from a blurb, so a work starts un-saved and reflects whatever you last did
// to it this page load.
// ---------------------------------------------------------------------------

/**
 * Per-work Marked-for-Later state. `known` marks a state we actually trust — set
 * once a work has been seeded (a listing that knows its works are saved), acted
 * on this session, or checked via {@link fetchWorkMarkState}. Until then the menu
 * treats the state as unknown and checks it on open rather than assuming un-saved.
 */
interface MarkState {
  saved: boolean
  busy: boolean
  known: boolean
  /**
   * We changed this state ourselves this session. Seeding reads the *page*, which
   * still shows the pre-toggle markup after a background {@link submitMark} — so
   * a re-run of this unit would otherwise re-seed the old
   * value and bring the saved-clock back on a work just marked read.
   */
  acted: boolean
  /**
   * The state came from the cached Marked for Later index rather than from this
   * page or a fetch — good enough to draw the indicator, but possibly out of date
   * by however long ago the list was last scraped. Opening the work's menu
   * re-checks a cached state against the archive before acting on it.
   */
  cached: boolean
  /**
   * The work is on the Marked for Later search view this page shows. The view
   * is the list itself, so its clock, and its menu's row to take it off, are
   * drawn there even where "Mark a work for later" leaves them off elsewhere:
   * that row is how a work is marked read from the view.
   */
  listed?: boolean
}
const savedState = new Map<string, MarkState>()

/** Works whose title button is checking the archive before saving them, so a second press waits. */
const laterChecks = new Set<string>()

/** Options for {@link seedMarkedForLater}. */
interface SeedOptions {
  /** The ids come from the cached index — see {@link MarkState.cached}. */
  cached?: boolean
  /** The ids are the Marked for Later view's works — see {@link MarkState.listed}. */
  listed?: boolean
}

/** Told of each work this page takes off Marked for Later from a work's menu. */
const takenOffListeners = new Set<(workId: string) => void>()

/**
 * Hear of every work taken off Marked for Later from a work's menu on this
 * page, whether or not the cached index held it — so the list's own view can
 * let it go. Returns the way to stop.
 */
export function onTakenOffMarkedForLater(listener: (workId: string) => void): () => void {
  takenOffListeners.add(listener)
  return () => takenOffListeners.delete(listener)
}

/**
 * Seed the shared session mark-for-later state for works already known to be
 * saved. The state normally starts empty (it can't be read from a blurb), but
 * some listings know every work on them is marked for later — the Search Marked
 * for Later view above all — so seeding lets the work menu offer "Mark as read"
 * (not "Mark for later") and show the saved-clock indicator from the first
 * render. A work mid-request (busy) is left untouched.
 *
 * The other seed is {@link file://../markedForLaterIndex.ts}, the cached id list
 * from the last bulk scrape, which is what puts the indicator on ordinary
 * listings. Those ids come in with `cached: true` and never overwrite a state
 * read first-hand.
 */
export function seedMarkedForLater(workIds: Iterable<string>, opts: SeedOptions = {}): void {
  for (const id of workIds) {
    const state = savedState.get(id)
    const listed = !!opts.listed || !!state?.listed
    // A toggle in flight, or one we already made, is fresher than the listing.
    if (state?.busy || state?.acted) {
      state.listed = listed
      continue
    }
    // Anything read off this page (or fetched) beats a possibly-stale cache.
    if (opts.cached && state?.known && !state.cached)
      continue
    savedState.set(id, { saved: true, busy: false, known: true, acted: false, cached: !!opts.cached, listed })
  }
}

/**
 * Read a work's Marked-for-Later state from its fetched page. The work header
 * renders one mark button whose form action is `/works/:id/mark_as_read` when the
 * work is already marked for later, or `/works/:id/mark_for_later` when it isn't.
 * Returns null when neither is present (e.g. logged out or the markup changed).
 */
export function parseMarkedForLater(doc: Document): boolean | null {
  const form = doc.querySelector('form.button_to[action*="/mark_as_read"], form.button_to[action*="/mark_for_later"]')
  const action = form?.getAttribute('action') ?? ''
  if (action.includes('/mark_as_read'))
    return true
  if (action.includes('/mark_for_later'))
    return false
  return null
}

/** Fetch a work page and read its current Marked-for-Later state. */
async function fetchWorkMarkState(workId: string): Promise<boolean | null> {
  // view_adult skips the adult-content interstitial, which omits the mark button.
  const doc = await fetchArchiveDocument(getArchiveLink(`/works/${workId}?view_adult=true`))
  return parseMarkedForLater(doc)
}

/**
 * Take a work off the reader's Marked for Later list on AO3. A work AO3 deleted
 * has no page left to mark read, so it comes off by its history entry, the way
 * the list's own Delete from History button takes it off; one whose entry
 * isn't known has nothing on AO3 to ask, and comes off this device alone.
 */
async function takeOffList(workId: string): Promise<void> {
  const sid = toShortId(workId)
  const removal = listRemoval(workId, sid ? (await cache.get('deletedWorks'))[sid] : undefined)
  if (removal.how === 'mark')
    return submitMark(workId, false)
  if (removal.how === 'local')
    return
  const userId = parseUser(document)?.userId
  if (!userId)
    throw new MarkRequestError(NOT_SIGNED_IN)
  await submitForm(removalForm(removal, userId)!)
}

/**
 * AO3's own mark button for a work — the `li.mark` form in a work page's header.
 * It renders exactly one of `mark_for_later` / `mark_as_read`, so asking for the
 * action we want also tells us whether it's the right one to press.
 *
 * Pressing it beats posting the request ourselves ({@link submitMark}): AO3
 * handles its own redirect, so the button flips to the opposite action and the
 * "added to your Marked for Later list" notice matches reality. A background POST
 * leaves both stale until the reader reloads by hand — and leaves a "Mark as
 * Read" button sitting there on a work that's already been marked read.
 *
 * Returns null on listings (no such form), where {@link submitMark} is the only
 * option — and is fine there, because nothing on the page claims otherwise.
 */
function nativeMarkButton(workId: string, save: boolean): HTMLButtonElement | null {
  const action = save ? 'mark_for_later' : 'mark_as_read'
  const form = document.querySelector<HTMLFormElement>(`form.button_to[action*="/works/${workId}/${action}"]`)
  return form?.querySelector<HTMLButtonElement>('button') ?? null
}

// ---------------------------------------------------------------------------
// Per-work marks (works only). Unlike mark-for-later these are ours, so the
// state is always known: each mark's packed id set is unpacked once per run into
// this cache, and the menu/indicators read it synchronously.
// ---------------------------------------------------------------------------

let markSets = new Map<MarkId, Set<string>>()

/** Re-read every local mark's id set from options at the start of a run. */
function loadMarkSets(marks: WorkMarks): void {
  markSets = new Map(localMarkIds(marks.marks).map(id => [id, markItems(marks.marks, id)]))
}

/** Whether this work carries this mark, as the cached sets have it. */
function carriesMark(workId: string, markId: MarkId): boolean {
  return markSets.get(markId)?.has(workId) ?? false
}

/**
 * The Mark for later button an earlier run left beside `link`: after its
 * indicator when it has one, otherwise where the indicator would go. A search
 * view meets blurbs it has decorated before, as {@link existingIndicator} says.
 */
function existingLaterButton(link: HTMLElement, indicator: HTMLElement | null): HTMLButtonElement | null {
  const candidate = indicator
    ? indicator.nextElementSibling
    : link instanceof HTMLAnchorElement ? link.nextElementSibling : link.lastElementChild
  return candidate instanceof HTMLButtonElement && candidate.dataset.ao3eAction === 'mark-for-later' ? candidate : null
}

/**
 * Mirror one mark write in the cached sets, so indicators can update without
 * waiting for the options round-trip. Reads the same {@link markClears} the
 * stored table does, so the two can't disagree about what a click just did:
 * the finer readings stack, and only the marks that stand alone in the group
 * come off.
 */
function noteMark(marks: WorkMarks, workId: string, markId: MarkId, on: boolean): void {
  if (!on) {
    markSets.get(markId)?.delete(workId)
    return
  }
  for (const other of markGroup(marks.marks, markId)) {
    if (markClears(marks.marks, markId, other))
      markSets.get(other)?.delete(workId)
  }
  markSets.get(markId)?.add(workId)
}

// ---------------------------------------------------------------------------
// Chapter counts, for the progress marks. Read from whatever this page states
// rather than kept anywhere: the count moves as the author posts, and the whole
// point of the ongoing mark is to notice when it has.
// ---------------------------------------------------------------------------

/**
 * Chapters published as far as this page says — from the blurb the anchor sits
 * in, else the work page's own stats. Null when neither is there, which every
 * caller reads as "don't guess".
 *
 * `closest` still resolves after HideWorks collapses a blurb, because its
 * wrapper goes *inside* the `<li>`. On a work page the anchor is the bare `<h2>`
 * title, nowhere near the stats, so the fallback is a `#main`-scoped descendant
 * selector — descendant, because `TotalStats.fixDl` rewraps `dl.stats`'s rows in
 * `<div>`s, and scoped, so a stats block fetched from elsewhere can't match.
 */
function publishedChapters(link: HTMLElement): number | null {
  const dd = link.closest('li.blurb')?.querySelector('dd.chapters')
    ?? document.querySelector('#main dl.stats dd.chapters')
  return readChapterCounts(dd)?.written ?? null
}

/**
 * The chapter open on a work page. Null anywhere else.
 *
 * Two different pages have to be told apart, because they number chapters
 * differently:
 *
 * - **Viewing the whole work** renders every chapter, and `div.chapter`'s
 *   `id="chapter-N"` counts them, so the highest is both the published count and
 *   the chapter you'd have read to.
 * - **Viewing one chapter** renders exactly one `div.chapter`, and it is always
 *   `id="chapter-1"` — the id numbers what is *on the page*, not what it is in
 *   the work. Reading chapter 7 alone would report chapter 1, quietly recording
 *   the wrong place every time. The chapter dropdown is the only thing on that
 *   page that names the work's own chapter number, in its option text
 *   ("7. Some Title"), so that is what we read.
 *
 * Only the server-rendered `selected` *attribute* counts, never the live
 * selection: changing the dropdown without submitting leaves you looking at the
 * chapter you were already on.
 */
function currentChapter(): number | null {
  const rendered = document.querySelectorAll('#chapters > div.chapter')

  // More than one chapter on the page means the whole work is being shown.
  if (rendered.length > 1) {
    let highest = 0
    for (const chapter of rendered) {
      const n = Number(chapter.id.replace(/\D/g, ''))
      if (Number.isFinite(n) && n > highest)
        highest = n
    }
    return highest > 0 ? highest : null
  }

  const option = document.querySelector<HTMLOptionElement>('#chapter_index option[selected]')
  const numbered = Number(option?.textContent?.match(/^\s*(\d+)\s*\./)?.[1])
  if (Number.isFinite(numbered) && numbered > 0)
    return numbered

  // A single-chapter work has no dropdown; one rendered chapter is chapter one.
  return rendered.length === 1 ? 1 : null
}

/** The work's title as this page shows it, for the editor's heading. */
function entityTitle(link: HTMLElement): string {
  return link.textContent?.trim().replace(/\s+/g, ' ') || 'this work'
}

// ---------------------------------------------------------------------------

abstract class FilterEntityToolbar extends unitReading('markForLaterButton', 'markForLaterToolbar', 'markGrid', 'markGridPinned', 'rules', 'searchMarkedForLater', 'searchProfileListsRefreshHours', 'workMarks') {
  /** `'work'` or `'series'` — used in labels, and the rule target for this kind. */
  protected abstract get noun(): 'work' | 'series'
  /** The path segment the entity's links use. */
  protected abstract get kind(): 'works' | 'series'
  /** Live registry of this kind's decorated links, shared across page runs. */
  protected abstract get entries(): EntityEntry[]
  /** Works fold in mark-for-later; series don't. */
  protected markEnabled(): boolean { return false }
  /** Whether this work's clock and mark-for-later row are drawn: where marking is on, and on the list's own view. */
  protected markShown(_id: string): boolean { return this.markEnabled() }
  /** Works fold in the per-work marks; series don't. */
  protected marksEnabled(): boolean { return false }
  /** Whether this entry's title offers the one-click Mark for later button. */
  protected laterButtonShown(_entry: EntityEntry): boolean { return false }

  /** Highlight colour shown on the star indicator when a highlight has no colour of its own. */
  protected get defaultColor(): string { return ruleTargetColor(this.noun, this.options.rules.colors) }

  /**
   * Links to decorate: every `/works/:id` (or `/series/:id`) link, returning the
   * id and the link the menu/indicator hang off. Works use the blurb title;
   * series use each series link.
   */
  protected links(): EntityLink[] {
    const out: EntityLink[] = []
    const selector = this.kind === 'works'
      ? '.blurb .header h4.heading a[href*="/works/"]'
      : 'a[href*="/series/"]'
    for (const el of this.root.querySelectorAll<HTMLAnchorElement>(selector)) {
      const id = entityIdFromURL(el.href, this.kind)
      if (id)
        out.push({ id, link: el })
    }
    return out
  }

  override async ready(): Promise<void> {
    this.entries.length = 0

    for (const { id, link, clickToOpen, after } of this.links()) {
      const indicator = after ? existingIndicator(after, { after: true }) : existingIndicator(link)
      const entry: EntityEntry = { link, id, indicator, after, button: after ? null : existingLaterButton(link, indicator) }
      this.entries.push(entry)
      if (!after)
        attachMenuTrigger(link, () => this.buildMenu(id, link), { clickToOpen, owner: this.owner })
      this.syncIndicator(entry)
    }

    this.logger.debug(`Added ${this.noun} menus to ${this.entries.length} links.`)
  }

  async buildMenu(id: string, link: HTMLElement): Promise<MenuItem[]> {
    // Read the freshest rules so the checked state is current.
    const rules = await options.get('rules')
    const key = entityKey(this.noun, id)
    const items: MenuItem[] = ruleBehaviorItems(key, findExactRule(rules.filters, key), { noun: this.noun, at: link, defaults: rules })

    if (this.marksEnabled())
      items.push(...this.markSetItems(id, link))

    if (this.markShown(id))
      items.push(this.markItem(id))

    // The work-page title isn't a link, so the copy/open-link rows don't apply.
    if (link instanceof HTMLAnchorElement)
      items.push(...standardLinkItems(link))
    return items
  }

  /**
   * One row per mark the work can take ({@link offeredMarkIds}) — read,
   * favorite, and whatever finer dispositions the mark table lists. All of it is
   * local state we already hold, so unlike the mark-for-later row these render
   * their real label immediately.
   *
   * A mark that tracks progress is several rows rather than one toggle, since
   * setting it means saying *where* you got to — see {@link progressItems}.
   */
  private markSetItems(id: string, link: HTMLElement): MenuItem[] {
    const { marks } = this.options.workMarks
    const items: MenuItem[] = []
    for (const markId of offeredMarkIds(marks, markId => carriesMark(id, markId))) {
      const config = marks[markId]!
      const has = carriesMark(id, markId)
      // The separator opens the mark block, so it belongs to whichever row comes
      // first — which is why this keys off the block, not the mark's position.
      const separatorBefore = items.length === 0
      if (markTracksProgress(marks, markId)) {
        items.push(...this.progressItems(id, markId, link, separatorBefore))
        continue
      }
      const noun = markLabel(marks, markId).toLowerCase()
      items.push({
        icon: markIcon(config.icon),
        label: has ? `Unmark as ${noun}` : `Mark as ${noun}`,
        tip: markDescription(marks, markId),
        action: has ? 'unmark' : 'mark',
        value: markId,
        scope: 'settings',
        separatorBefore,
        active: has,
        onSelect: () => this.onToggleMark(id, markId, !has),
      })
    }
    return items
  }

  /**
   * The rows for a progress mark. Unmarked, there's one row and it opens the
   * editor — you can't record "ongoing" without recording a chapter. Marked,
   * there are the two ways to move the chapter on without a dialog, the editor
   * (for the date, or to type a chapter by hand), and the way back out.
   *
   * The chapter never advances on its own: visiting a work page is not evidence
   * you read it, and a mark that quietly moved would be a mark you couldn't
   * trust to tell you what's new.
   */
  private progressItems(id: string, markId: MarkId, link: HTMLElement, separatorBefore: boolean): MenuItem[] {
    const { marks } = this.options.workMarks
    const config = marks[markId]!
    const noun = markLabel(marks, markId).toLowerCase()
    const openEditor = (): void => this.openProgressEditor(id, markId, link)

    const progress = progressFor(marks, markId, id)
    if (!progress) {
      return [{
        icon: markIcon(config.icon),
        label: `Mark as ${noun}…`,
        tip: markDescription(marks, markId),
        action: 'mark',
        value: markId,
        scope: 'settings',
        separatorBefore,
        onSelect: openEditor,
      }]
    }

    const rows: MenuItem[] = []
    const advance = (chapter: number, label: string, action: string, icon: () => Node): void => {
      rows.push({
        icon,
        label: `${label} (${chapter})`,
        action,
        value: String(chapter),
        scope: 'settings',
        // Re-recording the chapter it's already on would be a write that changed
        // nothing, so the row is shown (it says where you are) but inert.
        disabled: chapter === progress.chapter,
        onSelect: () => void this.saveProgress(id, markId, { ...progress, chapter }),
      })
    }

    const published = publishedChapters(link)
    if (published !== null)
      advance(published, 'Update to latest chapter', 'update-latest', () => <MdiFastForward />)
    const current = currentChapter()
    if (current !== null)
      advance(current, 'Update to current chapter', 'update-current', () => <MdiBookOpenPageVariant />)

    rows.push({
      icon: () => <MdiCalendarClock />,
      label: 'Set wait-until date…',
      action: 'set-wait',
      scope: 'settings',
      onSelect: openEditor,
    })
    rows.push({
      icon: markIcon(config.icon),
      label: `Unmark as ${noun}`,
      tip: markDescription(marks, markId),
      action: 'unmark',
      value: markId,
      scope: 'settings',
      active: true,
      onSelect: () => this.onToggleMark(id, markId, false),
    })
    rows[0]!.separatorBefore = separatorBefore
    return rows
  }

  /**
   * Open the chapter/wait-until editor for one work. Positioned at `at`, or
   * where the menu was opened, since the menu closes before a row's `onSelect`
   * runs and there's no event of our own left to read a point off.
   */
  protected openProgressEditor(id: string, markId: MarkId, link: HTMLElement, at = lastFloatingPoint()): void {
    const { marks } = this.options.workMarks
    openProgressEditor({
      title: entityTitle(link),
      progress: progressFor(marks, markId, id),
      published: publishedChapters(link),
      current: currentChapter(),
      at,
      onSave: entry => void this.saveProgress(id, markId, entry),
    })
  }

  /**
   * Record where the reader got to, then make sure the work is on Marked for
   * Later. In that order deliberately: the option write is dispatched unawaited
   * and survives a frame teardown, while anything after a network call may not
   * run at all.
   */
  private async saveProgress(id: string, markId: MarkId, entry: WorkProgress): Promise<void> {
    const marks = this.options.workMarks
    noteMark(marks, id, markId, true)
    applyMarkProgress(marks, id, markId, entry)
    this.syncEntriesFor(id)

    const noun = markLabel(marks.marks, markId).toLowerCase()
    toast(`Marked as ${noun} — last finished chapter ${entry.chapter}.`, { type: 'success' })

    // An ongoing work is the one disposition that isn't "done with it", so it
    // belongs on the to-read list rather than off it.
    await this.ensureSaved(id)
  }

  /**
   * Make sure a work is on the Marked for Later list, adding it if it isn't.
   *
   * Deliberately not {@link onMark}: that one *toggles*, and on a work page it
   * presses AO3's own button — which navigates, firing CaptureMarkButtons on the
   * way out, which would clear the very mark that asked for this.
   *
   * The state is checked before adding rather than assumed: marking an
   * already-saved work for later moves it to the top of the list, silently
   * reordering a list the reader may be working through.
   */
  private async ensureSaved(id: string): Promise<void> {
    if (!this.markShown(id))
      return
    const state = savedState.get(id) ?? { saved: false, busy: false, known: false, acted: false, cached: false }
    if (state.busy || (state.known && state.saved))
      return
    if ((this.certainSaved(id) ?? await this.checkMarked(id)) === true)
      return

    state.busy = true
    savedState.set(id, state)
    try {
      await submitMark(id, true)
      state.saved = true
      state.known = true
      state.cached = false
      // ...and must not be overwritten by a re-seed from the now-stale page.
      state.acted = true
      noteMarkedForLater(id, true)
      await this.keepSaved(id)
      toast('Added to your Marked for Later list.', { type: 'success' })
    }
    catch (err) {
      // The mark itself is already written, so this is a partial failure, not a
      // lost action — say so without implying nothing happened.
      this.logger.error(`Failed to add work ${id} to Marked for Later.`, err)
      toast('Marked, but could not add this work to your Marked for Later list.', { type: 'error' })
    }
    finally {
      state.busy = false
      savedState.set(id, state)
      this.syncEntriesFor(id)
    }
  }

  /**
   * Toggle one mark on a work. Every mark in the read group means "I'm done with
   * this", so when we already know the work is on the Marked for Later list it
   * comes off it too — that's the loop this feature exists to break. The list is
   * only touched when its state is known first-hand (seeded or acted on this
   * session); an unknown state is left alone rather than paying for a page fetch.
   */
  protected async onToggleMark(id: string, markId: MarkId, on: boolean): Promise<void> {
    await this.onToggleMarks(id, [{ markId, on }])
  }

  /**
   * Toggle several marks on a work at once, as a pinned rating grid writes them
   * when it is dismissed: every mark is written before the work comes off the
   * Marked for Later list, which on a work page reloads it, and it comes off
   * once however many of the marks would take it off.
   */
  protected async onToggleMarks(id: string, changes: readonly MarkGridChange[]): Promise<void> {
    if (!changes.length)
      return
    for (const { markId, on } of changes)
      this.setMarkLocally(id, markId, on)

    const state = savedState.get(id)
    const { marks } = this.options.workMarks
    // A progress mark sits in the read group without meaning what the group
    // means — an ongoing work is precisely one you're *not* done with — so it
    // must not take the work off the list the way its neighbours do.
    const done = changes.some(({ markId, on }) => on && markRoot(marks, markId) === READ_MARK && !markTracksProgress(marks, markId))
    if (done && this.markShown(id) && state?.saved && !state.busy) {
      await this.onMark(id, markChangesMessage(marks, changes, true))
      return
    }
    toast(markChangesMessage(marks, changes, false), { type: 'success' })
  }

  /**
   * Apply one specific mark and show it immediately. Goes through
   * {@link applyMark} — one of the two writers of marks — so an explicit choice
   * behaves the same wherever it's made.
   *
   * The indicator is updated optimistically rather than waiting for the options
   * round-trip (whose change event re-runs every unit and rebuilds it anyway).
   */
  protected setMarkLocally(id: string, markId: MarkId, on: boolean): void {
    noteMark(this.options.workMarks, id, markId, on)
    applyMark(this.options.workMarks, id, markId, on)
    this.syncEntriesFor(id)
  }

  /**
   * Clear the read *disposition* rather than one specific mark — what AO3's own
   * Mark for Later button means (see {@link applyMarkGroup}).
   *
   * A progress mark stays, as {@link setMarkGroup} keeps it in storage: an
   * ongoing work belongs on the list. Mirrored here so `markSets` agrees, or the
   * indicator would go on showing the old mark until the next full re-run.
   */
  protected clearReadLocally(id: string): void {
    const marks = this.options.workMarks
    for (const markId of markGroup(marks.marks, READ_MARK)) {
      if (markSets.get(markId)?.has(id) && !markTracksProgress(marks.marks, markId))
        noteMark(marks, id, markId, false)
    }
    applyMarkGroup(marks, id, false)
    this.syncEntriesFor(id)
  }

  /**
   * The Mark for Later / Mark as Read row. When the work's saved state is known
   * first-hand (acted on this session, read off this page, or seeded by a listing
   * that knows its works are saved — the Marked for Later search view), it renders
   * directly and stands.
   *
   * Otherwise the row opens *with* the menu and patches itself once a background
   * fetch of the work page reveals the real state, so opening never waits on the
   * network. What it shows meanwhile depends on how much we know:
   *
   * - a cached state (from the Marked for Later index) renders as the real,
   *   usable action straight away — the check only corrects it if the list has
   *   moved on since the last scrape;
   * - knowing nothing at all, a disabled "Checking…" placeholder.
   */
  private markItem(id: string): MenuItem {
    const state = savedState.get(id)
    const certain = this.certainSaved(id)
    if (certain !== null)
      return this.markAction(id, certain, state?.busy ?? false)

    const resolve = async (): Promise<MenuItem> => {
      const saved = await this.checkMarked(id)
      const busy = savedState.get(id)?.busy ?? false
      if (saved === null) {
        // Couldn't reach the archive. A cached state is still the best answer we
        // have, so leave that row usable rather than replacing it with nothing.
        return state?.known
          ? this.markAction(id, state.saved, busy)
          : { icon: () => <MdiClockPlusOutline />, label: 'Mark for later (unavailable)', action: 'check-for-later', disabled: true }
      }
      return this.markAction(id, saved, busy)
    }

    if (state?.known)
      return { ...this.markAction(id, state.saved, state.busy), resolve }

    return {
      icon: () => <MdiClockPlusOutline />,
      label: 'Checking Marked for Later…',
      action: 'check-for-later',
      scope: 'account',
      disabled: true,
      resolve,
    }
  }

  /**
   * The resolved, actionable Mark for Later / Mark as Read row. When read marks
   * are on there's already a "Mark as read" row above (which also unsaves), so
   * this one is relabelled to what it uniquely does — otherwise the menu would
   * carry two identically-labelled actions.
   */
  private markAction(id: string, saved: boolean, busy: boolean): MenuItem {
    const savedLabel = this.marksEnabled() ? 'Remove from Marked for Later' : 'Mark as read'
    return {
      icon: () => (saved ? <MdiClockCheck /> : <MdiClockPlusOutline />),
      label: saved ? savedLabel : 'Mark for later',
      action: saved ? 'unmark-for-later' : 'mark-for-later',
      scope: 'account',
      disabled: busy,
      onSelect: () => this.onMark(id),
    }
  }

  /**
   * The work's saved state where it is known for certain without asking AO3:
   * read first-hand this session, or from a saved-work index recent enough to
   * answer for it ({@link savedFromIndex}). Null when only a fetch of the work's
   * page would say.
   */
  private certainSaved(id: string): boolean | null {
    const state = savedState.get(id)
    if (state?.known && !state.cached)
      return state.saved
    return savedFromIndex(id, refreshIntervalMs(this.options.searchProfileListsRefreshHours))
  }

  /**
   * Fetch the work page to read its current Marked-for-Later state, record it in
   * the shared session state (unless a toggle is mid-flight), and refresh the
   * saved-clock indicator on every blurb showing this work. Returns the saved
   * state, or null if it couldn't be determined.
   */
  private async checkMarked(id: string): Promise<boolean | null> {
    let saved: boolean | null
    try {
      saved = await fetchWorkMarkState(id)
    }
    catch (err) {
      this.logger.warn(`Could not load Marked for Later state for work ${id}.`, err)
      return null
    }
    if (saved === null)
      return null
    const state = savedState.get(id) ?? { saved: false, busy: false, known: false, acted: false, cached: false }
    // A toggle in flight, or one we already made, is the freshest intent.
    if (state.busy || state.acted)
      return state.saved
    state.saved = saved
    state.known = true
    // Straight from the archive, so it supersedes anything the index said — and
    // the index itself, which may have been what we just disagreed with.
    state.cached = false
    noteMarkedForLater(id, saved)
    savedState.set(id, state)
    this.syncEntriesFor(id)
    return saved
  }

  /**
   * Put a work just saved for later from here on the stored copy of the
   * Marked for Later list, with the blurb this page shows it by, so the list
   * opens with it ({@link putOnMarkedForLater}). Awaited before the toast says
   * it's saved, and never a reason to say it wasn't: the save itself is done.
   *
   * A work page has no blurb to take; its work is kept from the page itself
   * ({@link file://./KeepMarkedForLater.ts}).
   */
  private async keepSaved(id: string): Promise<void> {
    const userId = parseUser(document)?.userId
    if (!userId || !this.options.searchMarkedForLater)
      return
    const blurb = this.entries
      .filter(entry => entry.id === id)
      .map(entry => entry.link.closest<HTMLLIElement>('li.blurb'))
      .find(li => li?.isConnected)
    if (!blurb)
      return
    try {
      await putOnMarkedForLater(userId, blurb, 'listing')
    }
    catch (err) {
      this.logger.error(`Could not put work ${id} on the stored Marked for Later list.`, err)
    }
  }

  /** Refresh the indicator on every decorated link showing this entity. */
  protected syncEntriesFor(id: string): void {
    for (const entry of this.entries) {
      if (entry.id === id)
        this.syncIndicator(entry)
    }
  }

  protected computeStates(id: string): IndicatorState[] {
    const states: IndicatorState[] = []
    const behavior = ruleIndicatorBehavior(ruleBehavior(this.options.rules.filters, entityKey(this.noun, id)))
    if (behavior)
      states.push(behavior)
    // A work carrying a progress mark is kept on Marked for Later deliberately
    // (see `ensureSaved`), so the clock would be on every one of them saying
    // something the calendar already implies. Drop it and let the mark speak.
    const ongoing = this.marksEnabled()
      && progressMarkIds(this.options.workMarks.marks).some(markId => markSets.get(markId)?.has(id))
    if (this.markShown(id) && !ongoing && savedState.get(id)?.saved)
      states.push(markIndicatorState(SAVED_MARK))
    if (this.marksEnabled()) {
      for (const [markId, ids] of markSets) {
        if (ids.has(id))
          states.push(markIndicatorState(markId))
      }
    }
    return states
  }

  /**
   * What the marks with per-work state have to say about *this* work: hover text
   * and indicator colour, both derived from the same readiness. Only the
   * progress marks have any — every other indicator means one thing everywhere.
   *
   * Both are left out (so the mark's own label and colour stand) whenever the
   * chapter count can't be found: half a hint is worse than none, and
   * `entry.link` may be detached, since the module-scoped registry is shared
   * with the search view, which resets it.
   */
  private markOverrides(entry: EntityEntry): {
    titles?: Record<MarkId, string>
    colors?: Record<MarkId, string>
  } {
    if (!this.marksEnabled())
      return {}
    const { marks } = this.options.workMarks
    const today = todayEpochDays()
    let titles: Record<MarkId, string> | undefined
    let colors: Record<MarkId, string> | undefined
    for (const markId of progressMarkIds(marks)) {
      const progress = progressFor(marks, markId, entry.id)
      if (!progress)
        continue
      const published = publishedChapters(entry.link)
      if (published === null)
        continue
      const label = markLabel(marks, markId)
      titles ??= {}
      titles[markId] = `${label}\n${describeProgress(progress, published, today)}`
      const color = readinessColor(readiness(progress, published, today), marks[markId]?.color)
      if (color) {
        colors ??= {}
        colors[markId] = color
      }
    }
    return { titles, colors }
  }

  protected syncIndicator(entry: EntityEntry): void {
    const next = buildIndicators(this.computeStates(entry.id), {
      highlightColor: this.defaultColor,
      marks: this.options.workMarks.marks,
      ...this.markOverrides(entry),
    })
    if (next)
      attachMenuTrigger(this.own(next), () => this.buildMenu(entry.id, entry.link), { indicator: true, link: entry.link, owner: this.owner })

    if (entry.indicator && next)
      entry.indicator.replaceWith(next)
    else if (entry.indicator && !next)
      entry.indicator.remove()
    else if (!entry.indicator && next)
      this.insertIndicator(entry, next)

    entry.indicator = next
    this.syncLaterButton(entry)
  }

  /**
   * Draw, redraw or take away the entry's Mark for later button. Drawn afresh
   * each time, as the indicator is, so the one on screen is always this run's.
   * It goes after the indicator, where the filled icon appears once the work is
   * saved; right-click or a long press opens the work's menu, as on the icons.
   */
  private syncLaterButton(entry: EntityEntry): void {
    if (!this.laterButtonShown(entry)) {
      entry.button?.remove()
      entry.button = null
      return
    }
    const { id, link } = entry
    const next = buildMarkForLaterButton(this.options.workMarks.marks[SAVED_MARK], {
      busy: !!savedState.get(id)?.busy || laterChecks.has(id),
      onPress: () => void this.onPressLater(id),
    })
    borrowMenuTrigger(this.own(next), () => link)
    entry.button?.remove()
    if (entry.indicator)
      entry.indicator.after(next)
    else
      this.insertIndicator(entry, next)
    entry.button = next
  }

  /**
   * Save a work for later from its title button. A state we only have from the
   * cached index, or none at all, is checked against the archive first, as
   * {@link ensureSaved} does: saving a work that is already on the list moves it
   * to the top, reordering a list the reader may be working through.
   */
  private async onPressLater(id: string): Promise<void> {
    const state = savedState.get(id)
    if (state?.busy || laterChecks.has(id))
      return
    if (this.certainSaved(id) === true) {
      toast('Already on your Marked for Later list.', { type: 'success' })
      return
    }
    if (this.certainSaved(id) === null) {
      laterChecks.add(id)
      this.syncEntriesFor(id)
      let saved: boolean | null
      try {
        saved = await this.checkMarked(id)
      }
      finally {
        laterChecks.delete(id)
      }
      if (saved !== false) {
        this.syncEntriesFor(id)
        if (saved)
          toast('Already on your Marked for Later list.', { type: 'success' })
        else
          toast('Could not update your Marked for Later list.', { type: 'error' })
        return
      }
    }
    await this.onMark(id)
  }

  /**
   * Place a freshly built indicator relative to its anchor. Blurb/series titles are
   * links, so the indicator sits right after them, inline in the heading. The work
   * page's own title is a bare `<h2>` block — append inside it so the indicator
   * stays on the title's line instead of dropping to the next. An entry placed
   * elsewhere ({@link EntityEntry.after}) goes where it says.
   */
  protected insertIndicator(entry: EntityEntry, indicator: HTMLElement): void {
    if (entry.after)
      entry.after.after(indicator)
    else if (entry.link instanceof HTMLAnchorElement)
      entry.link.after(indicator)
    else
      entry.link.append(indicator)
  }

  /**
   * Toggle the work on or off the Marked for Later list. Saving it clears the
   * read mark — it's back on the to-read pile — but taking it off leaves the
   * marks alone: that is a choice not to mark it read, and a caller that did
   * mark it has already said so (and says so in `removed`, the toast).
   */
  async onMark(id: string, removed = 'Removed from your Marked for Later list.'): Promise<void> {
    const state = savedState.get(id) ?? { saved: false, busy: false, known: false, acted: false, cached: false }
    if (state.busy)
      return
    const save = !state.saved

    // On a work page, let AO3's own button do it — it reloads the page, so its
    // mark button and notice end up telling the truth. This navigates away, so
    // nothing below runs.
    const native = nativeMarkButton(id, save)
    if (native) {
      if (save)
        native.click()
      else
        pressToUnsaveOnly(native)
      return
    }

    state.busy = true
    savedState.set(id, state)
    try {
      await (save ? submitMark(id, true) : takeOffList(id))
      state.saved = save
      // We now know this work's state first-hand, so future opens skip the check.
      state.known = true
      state.cached = false
      // ...and must not be overwritten by a re-seed from the now-stale page.
      state.acted = true
      // Keep the cached index in step, so every other listing agrees with what
      // just happened rather than waiting for the next bulk scrape.
      noteMarkedForLater(id, save)
      // On the native-button path CaptureMarkButtons clears the read mark — this
      // branch is the fetch fallback, where no button exists.
      if (save && this.marksEnabled())
        this.clearReadLocally(id)
      if (save)
        await this.keepSaved(id)
      else
        takenOffListeners.forEach(listener => listener(id))
      toast(save ? 'Saved for later.' : removed, { type: 'success' })
    }
    catch (err) {
      this.logger.error(`Failed to update mark-for-later for work ${id}.`, err)
      toast('Could not update your Marked for Later list.', { type: 'error' })
    }
    finally {
      state.busy = false
      savedState.set(id, state)
      // Reflect the saved-clock on every blurb showing this work.
      this.syncEntriesFor(id)
    }
  }
}

const workEntries: EntityEntry[] = []
const seriesEntries: EntityEntry[] = []

/** This run's subscription to the saved-work index, taken down by the next clean. */
let stopHearing: (() => void) | null = null

export class FilterWorkToolbar extends FilterEntityToolbar {
  static override get name() { return 'FilterWorkToolbar' }

  // The work menu appears wherever its actions are useful: when rules are on
  // (hide/highlight/always-show), mark-for-later is on, or per-work marks are on
  // — and on the Marked for Later search view whatever else is, since a work is
  // marked read there from its menu.
  override get enabled() {
    return this.options.rules.enabled || this.options.markForLaterToolbar || this.options.workMarks.enabled
      || ((this.options.searchMarkedForLater || linkedTo('marked-for-later')) && ownMarkedForLaterPage() !== null)
  }

  protected override get noun() { return 'work' as const }
  protected override get kind() { return 'works' as const }
  protected override get entries() { return workEntries }

  protected override markEnabled(): boolean {
    // Marking needs a logged-in session, and only when the feature is enabled.
    return this.options.markForLaterToolbar && document.body.classList.contains('logged-in')
  }

  protected override markShown(id: string): boolean {
    return this.markEnabled() || (!!savedState.get(id)?.listed && document.body.classList.contains('logged-in'))
  }

  // The per-work marks are ours alone — no AO3 session needed.
  protected override marksEnabled(): boolean { return this.options.workMarks.enabled }

  /** Beside a title, not the work page's foot, and only for a work neither read nor saved. */
  protected override laterButtonShown(entry: EntityEntry): boolean {
    if (entry.after || !this.markEnabled() || !this.options.markForLaterButton)
      return false
    const carries = this.marksEnabled() ? (markId: MarkId) => carriesMark(entry.id, markId) : () => false
    return offersMarkForLater(this.options.workMarks.marks, carries, savedState.get(entry.id)?.saved ?? false)
  }

  override async ready(): Promise<void> {
    loadMarkSets(this.options.workMarks)
    // Weakest source first: each of the three may overwrite the one before it.
    await this.seedFromIndex()
    this.seedMarkedForLaterPage()
    this.seedWorkPageMark()
    await super.ready()
    stopHearing?.()
    stopHearing = this.markEnabled() ? onSavedChange((id, saved) => this.onSavedChange(id, saved)) : null
    this.offerMarkGrid()
  }

  /** Each changed work's indicator and Mark for later button, drawn again from the table now; and the rating grid, which reads it. */
  override marksChanged(works: ReadonlySet<string>): void {
    loadMarkSets(this.options.workMarks)
    for (const id of works)
      this.syncEntriesFor(id)
    this.offerMarkGrid()
  }

  /**
   * Hand the rating grid this page's work, when it is a work page and the grid
   * is on. A run over somewhere with no work title (a site export's list) hands
   * nothing over, and leaves the grid to the work page that did.
   */
  private offerMarkGrid(): void {
    const work = this.workPage()
    if (!work || !this.options.markGrid || !this.marksEnabled())
      return
    const { id, title } = work
    setMarkGridHost({
      workId: id,
      title: entityTitle(title),
      anchor: title,
      marks: () => this.options.workMarks.marks,
      carries: markId => carriesMark(id, markId),
      opensEditor: markId => markTracksProgress(this.options.workMarks.marks, markId),
      choose: (markId, on, at) => {
        if (on && markTracksProgress(this.options.workMarks.marks, markId))
          this.openProgressEditor(id, markId, title, at)
        else
          void this.onToggleMark(id, markId, on)
      },
      chooseAll: changes => void this.onToggleMarks(id, changes),
      pinned: this.options.markGridPinned,
      setPinned: on => void options.set({ markGridPinned: on }),
      move: (markId, target, side) => applyMarkMove(this.options.workMarks, markId, target, side),
    })
  }

  /**
   * The work page's own title and the work it names, or null anywhere else. A
   * site export's copy of a work names its work on the copy itself, where there
   * is no AO3 address or work navigation to read it from.
   */
  private workPage(): { id: string, title: HTMLElement } | null {
    const title = workPageTitle(this.root)
    const id = title?.closest<HTMLElement>('[data-ao3e-work-id]')?.dataset.ao3eWorkId ?? workPageId()
    return title && id ? { id, title } : null
  }

  /**
   * A work saved for later or taken off the list, here or in another tab: the
   * indicator follows. Another tab's toggle is as first-hand as one of ours,
   * and this page's own markup still says otherwise, so it is held as ours
   * ({@link MarkState.acted}) and a re-seed from the page can't undo it. A
   * toggle in flight here is left to settle.
   */
  private onSavedChange(id: string, saved: boolean): void {
    const state = savedState.get(id)
    if (state?.busy || (state?.known && !state.cached && state.saved === saved))
      return
    savedState.set(id, { saved, busy: false, known: true, acted: true, cached: false })
    this.syncEntriesFor(id)
  }

  /**
   * Seed the saved state from the cached Marked for Later index, which is what
   * puts the saved indicator on an ordinary listing: the states are known from
   * the last bulk scrape rather than from a request per work, which is the cost
   * that kept the indicator off listings entirely.
   *
   * Seeded before the menus are built so the indicators are right on first paint.
   * They're flagged `cached`, so opening a work's menu still re-checks that one
   * work before offering to act on it.
   */
  private async seedFromIndex(): Promise<void> {
    if (!this.markEnabled())
      return
    const userId = parseUser(document)?.userId
    if (!userId)
      return
    const ids = await loadMarkedForLaterIndex(userId)
    if (ids.size)
      seedMarkedForLater(ids, { cached: true })
  }

  /**
   * Seed the shared mark-for-later state from the reading-history page, where
   * each blurb states it: AO3 appends "(Marked for Later.)" to the `h4.viewed`
   * heading of every saved work (on both the full history and the `?show=to-read`
   * view). Without this the work menu on the very page you triage from would
   * treat each saved state as unknown — and "Mark as read" would then leave the
   * work sitting on the list.
   */
  private seedMarkedForLaterPage(): void {
    if (!this.markEnabled() || !/^\/users\/[^/]+\/readings\/?$/.test(location.pathname))
      return

    const saved: string[] = []
    for (const blurb of this.root.querySelectorAll<HTMLElement>('li.blurb[id^="work_"]')) {
      const id = blurb.id.slice('work_'.length)
      if (id && blurb.querySelector('h4.viewed')?.textContent?.includes('Marked for Later'))
        saved.push(id)
    }
    seedMarkedForLater(saved)
  }

  /**
   * On the blurb-less work page the title link doesn't exist, so decorate the
   * page's own `<h2>` title with the same work menu (and indicator).
   *
   * The indicator is repeated beside the "Mark as Read" AO3 puts at the foot of
   * a work on your Marked for Later list — where you are when you finish it —
   * so a finer read mark can be chosen there rather than back up at the title.
   * Its menu is the title's, so choosing one does exactly what it does there.
   */
  protected override links(): EntityLink[] {
    const found = super.links()
    const work = this.workPage()
    if (!work)
      return found
    const { id, title } = work
    // The work page's own title opens on a plain click as well as the usual
    // right-click/long-press. Unlike a blurb's title it isn't a link, so there
    // is no navigation to suppress and nothing else a click could have meant.
    found.push({ id, link: title, clickToOpen: true })
    const foot = this.root.querySelector<HTMLElement>(
      `#feedback ul.actions form.button_to[action*="/works/${id}/mark_as_read"]`,
    )
    if (foot)
      found.push({ id, link: title, after: foot })
    return found
  }

  /**
   * The work page carries its own Mark for Later / Mark as Read button, so read the
   * saved state straight from it — no background page-fetch the way a blurb needs.
   * Seeded before {@link ready} builds the menu so the title's action label and
   * saved indicator are right from the first render.
   */
  private seedWorkPageMark(): void {
    if (!this.markEnabled())
      return
    const id = workPageId()
    // Don't clobber a toggle in flight, or one we already made — after a
    // background toggle this page's own mark button still shows the old state.
    const state = id ? savedState.get(id) : undefined
    if (!id || state?.busy || state?.acted)
      return
    const saved = parseMarkedForLater(document)
    if (saved !== null) {
      savedState.set(id, { saved, busy: false, known: true, acted: false, cached: false })
      // The page states it, so the index can be corrected for free.
      noteMarkedForLater(id, saved)
    }
  }

  static override async clean(): Promise<void> {
    stopHearing?.()
    stopHearing = null
    retireMarkGridHost()
    workEntries.length = 0
    clearMenuTriggers(this.name)
  }
}

export class FilterSeriesToolbar extends FilterEntityToolbar {
  static override get name() { return 'FilterSeriesToolbar' }
  override get enabled() { return this.options.rules.enabled }
  protected override get noun() { return 'series' as const }
  protected override get kind() { return 'series' as const }
  protected override get entries() { return seriesEntries }

  static override async clean(): Promise<void> {
    seriesEntries.length = 0
    clearMenuTriggers(this.name)
  }

  /** A series shows no work's marks: only the table's labels and icons, which a mark leaves as they are. */
  override marksChanged(): void {}
}
