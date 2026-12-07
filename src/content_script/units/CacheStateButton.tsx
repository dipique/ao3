import MdiDownloadBoxOutline from '~icons/mdi/download-box-outline.jsx'
import MdiDownloadBox from '~icons/mdi/download-box.jsx'
import MdiDownloadOutline from '~icons/mdi/download-outline.jsx'

import type { BlurbSource, WorkCacheState } from '#common'

import {
  ADDON_CLASS,
  BLURB_DATA_PREFIX,
  BLURB_PREFIX,
  entityIdFromURL,
  idFromBlurbKey,
  nextWorkCacheStep,
  toast,
  WORK_CACHE_BUSY,
  WORK_CACHE_FAILED,
  WORK_CACHE_LABELS,
  WORK_TEXT_RATE_LIMITED,
  workCacheState,
  workTextFailed,
} from '#common'
import { PATIENCE } from '#content_script/archiveFetch.js'
import { parseWork } from '#content_script/blurb.js'
import { readRecords, removeBlurbs, storeWorks } from '#content_script/searchView/blurbStore.ts'
import { pristineBlurb } from '#content_script/searchView/pristine.ts'
import { blurbFromLivePage } from '#content_script/searchView/workPageBlurb.tsx'
import { loadCachedTextIds } from '#content_script/siteExport/cachedTextIds.ts'
import { cacheWorkText } from '#content_script/siteExport/fetchWorkText.ts'
import { freshnessFromWork, WORK_TEXT_INDEX_KEY } from '#content_script/siteExport/workText.ts'
import { removeWorkTexts } from '#content_script/siteExport/workTextCache.ts'
import { unitReading } from '#content_script/Unit.js'
import { workPageId, workPageTitle } from '#content_script/workPage.ts'
import React from '#dom'

const CLASS = `${ADDON_CLASS}--cache-state`
const ACTION = 'cache-state'

const ICONS: Record<WorkCacheState, () => Node> = {
  none: () => <MdiDownloadOutline aria-hidden="true" />,
  blurb: () => <MdiDownloadBoxOutline aria-hidden="true" />,
  text: () => <MdiDownloadBox aria-hidden="true" />,
}

/** A button's work, and the work's blurb as AO3 drew it, copied before any unit decorated the page. */
interface Source {
  id: string
  blurb: HTMLLIElement
  src: BlurbSource
}

const sources = new WeakMap<HTMLButtonElement, Source>()

/** Works whose button is mid-press. Outlives a re-run, which draws the buttons afresh. */
const pressing = new Set<string>()

/** This page's subscription to the two stores, taken down by the next clean. */
let stopListening: (() => void) | null = null

/**
 * "Cache button beside titles": a download icon beside each work's title — a
 * blurb's on a listing or search view, and the work page's own — saying how
 * much of the work is cached ({@link workCacheState}). Each press takes the next
 * step ({@link nextWorkCacheStep}): keep the blurb this page shows, then fetch
 * and keep the work's text, then forget both.
 *
 * Before the title, so it never sits where the work menu's indicators and Mark
 * for later button look for their own on a re-run. Before TextReplace in the
 * unit order, and copying each blurb before anything is awaited, so the blurb it
 * keeps is the author's and not the page's rewrite of it.
 */
export class CacheStateButton extends unitReading('cacheComments', 'cacheStateButton') {
  static override get name() { return 'CacheStateButton' }
  // A site export draws the same blurbs, with no store to keep them in.
  override get enabled() { return this.options.cacheStateButton && process.env.CONTEXT !== 'site' }

  static override async clean(): Promise<void> {
    stopListening?.()
    stopListening = null
  }

  override async ready(): Promise<void> {
    const found = this.sources()
    for (const source of found)
      this.place(source)
    if (!found.length)
      return
    await loadCachedTextIds()
    stopListening ??= listen()
    await redraw(found.map(source => source.id))
  }

  /** Every work title in the root without a button yet, with its blurb copied as it is now. */
  private sources(): (Source & { title: HTMLElement })[] {
    const out: (Source & { title: HTMLElement })[] = []
    for (const link of this.root.querySelectorAll<HTMLAnchorElement>('.blurb .header h4.heading a[href*="/works/"]')) {
      const id = entityIdFromURL(link.href, 'works')
      const li = link.closest<HTMLLIElement>('li.blurb')
      if (id && li && !hasButton(link.parentElement!))
        out.push({ id, title: link, blurb: pristineBlurb(li), src: 'listing' })
    }
    const title = this.root === document ? workPageTitle(document) : null
    const id = title ? workPageId() : null
    const blurb = id ? blurbFromLivePage(id) : null
    if (title && id && blurb && !hasButton(title))
      out.push({ id, title, blurb, src: 'workPage' })
    return out
  }

  private place({ title, ...source }: Source & { title: HTMLElement }): void {
    const button = (
      <button type="button" class={`${ADDON_CLASS}  ${CLASS}`} data-ao3e-action={ACTION} data-ao3e-work={source.id} />
    ) as HTMLElement as HTMLButtonElement
    sources.set(button, source)
    button.addEventListener('click', (event) => {
      // A blurb's title is a link: the button sits beside it, not in it, but a
      // click on it should never reach a handler that follows the work.
      event.preventDefault()
      event.stopPropagation()
      void this.press(button)
    })
    paint(button, 'none')
    // A blurb's heading starts with the title link; the work page's title is
    // the heading itself.
    if (title instanceof HTMLAnchorElement)
      title.before(this.own(button))
    else
      title.prepend(this.own(button))
  }

  private async press(button: HTMLButtonElement): Promise<void> {
    const source = sources.get(button)
    const state = button.dataset.ao3eState as WorkCacheState | undefined
    if (!source || !state || pressing.has(source.id))
      return
    pressing.add(source.id)
    await redraw([source.id])
    try {
      switch (nextWorkCacheStep(state)) {
        case 'keepBlurb':
          await keepBlurb(source)
          break
        case 'keepText':
          await this.keepText(source)
          break
        case 'forget':
          await Promise.all([removeBlurbs([source.id]), removeWorkTexts([source.id])])
          break
      }
    }
    catch (err) {
      this.logger.error(`Could not update the cache of work ${source.id}.`, err)
      toast(WORK_CACHE_FAILED, { type: 'error' })
    }
    finally {
      pressing.delete(source.id)
      await redraw([source.id])
    }
  }

  /** Fetch the work's text and keep it, against the facts its blurb gives. */
  private async keepText(source: Source): Promise<void> {
    const work = parseWork(source.blurb.cloneNode(true) as HTMLLIElement, 0)
    const result = await cacheWorkText(freshnessFromWork(work), undefined, {
      comments: this.options.cacheComments,
      patience: PATIENCE.interactive,
    })
    if (result.rateLimited)
      toast(WORK_TEXT_RATE_LIMITED, { type: 'error' })
    else if (result.failure)
      toast(workTextFailed(result.message), { type: 'error' })
  }
}

function hasButton(heading: Element): boolean {
  return heading.querySelector(`:scope > [data-ao3e-action="${ACTION}"]`) !== null
}

/** Keep the blurb this page shows, as the store would from a listing or a visit to the work. */
async function keepBlurb(source: Source): Promise<void> {
  const work = parseWork(source.blurb.cloneNode(true) as HTMLLIElement, 0)
  work.src = source.src
  work.seenAt = Date.now()
  await storeWorks([work])
}

function buttonsFor(id: string): HTMLButtonElement[] {
  return [...document.querySelectorAll<HTMLButtonElement>(`button[data-ao3e-action="${ACTION}"][data-ao3e-work="${id}"]`)]
}

/** Read what the stores hold for these works, and draw every button showing one of them. */
async function redraw(ids: readonly string[]): Promise<void> {
  const unique = [...new Set(ids)]
  const [records, texts] = await Promise.all([readRecords(unique), loadCachedTextIds()])
  for (const id of unique) {
    const state = workCacheState({ blurb: records.get(id)?.html !== undefined, text: texts.has(id) })
    for (const button of buttonsFor(id))
      paint(button, state)
  }
}

function paint(button: HTMLButtonElement, state: WorkCacheState): void {
  const busy = pressing.has(button.dataset.ao3eWork!)
  const label = busy ? WORK_CACHE_BUSY : WORK_CACHE_LABELS[state]
  button.dataset.ao3eState = state
  button.title = label
  button.setAttribute('aria-label', label)
  button.disabled = busy
  button.replaceChildren(ICONS[state]())
}

/**
 * Follow the stores as they change, from this page or another: a blurb kept or
 * forgotten, or the cached-text index rewritten. Only the works with a button
 * on the page are read again.
 */
function listen(): () => void {
  const listener = (changes: Record<string, unknown>, area: string): void => {
    if (area !== 'local')
      return
    const shown = new Set([...document.querySelectorAll<HTMLElement>(`[data-ao3e-action="${ACTION}"]`)].map(el => el.dataset.ao3eWork!))
    if (!shown.size)
      return
    const changed = new Set<string>()
    for (const key of Object.keys(changes)) {
      if (key === WORK_TEXT_INDEX_KEY)
        return void redraw([...shown])
      if (key.startsWith(BLURB_PREFIX) || key.startsWith(BLURB_DATA_PREFIX)) {
        const id = idFromBlurbKey(key)
        if (id && shown.has(id))
          changed.add(id)
      }
    }
    if (changed.size)
      void redraw([...changed])
  }
  browser.storage.onChanged.addListener(listener)
  return () => browser.storage.onChanged.removeListener(listener)
}
