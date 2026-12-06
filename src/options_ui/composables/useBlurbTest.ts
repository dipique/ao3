import type { BlurbFields, BlurbTestRecord } from '#common'

import { cache, deepToRaw } from '#common'
import { loadTestBlurb } from '#content_script/testBlurb.ts'

import type { Severity } from '../model/severity.ts'

import { BLURB_TEST_VERSION, LOAD_FAILURES, LOADED_FROM, loadFailure, NOT_A_WORK, parseWorkRef, readBlurbTest } from '../model/blurbTest.ts'

/** A line about the last load: how it went. */
export interface LoadNote {
  severity: Severity
  text: string
}

/**
 * The blurb the blurb display test shows: read from storage as the page
 * opens, replaced by each work loaded and each edit saved, and written back
 * so the same one is there next visit.
 */
export function useBlurbTest() {
  const fields = shallowRef<BlurbFields | null>(null)
  const loading = ref(false)
  const note = shallowRef<LoadNote | null>(null)
  let controller: AbortController | null = null

  void cache.get('blurbTest').then((stored) => {
    // A work loaded before storage answered is the newer.
    fields.value ??= readBlurbTest(stored)
  })

  function keep(next: BlurbFields): Promise<void> {
    fields.value = next
    const record: BlurbTestRecord = { v: BLURB_TEST_VERSION, fields: deepToRaw(next) }
    return cache.set({ blurbTest: record })
  }

  /** Load the work `text` names, from this browser's blurbs if it keeps one, else from AO3. */
  async function load(text: string): Promise<void> {
    const workId = parseWorkRef(text)
    if (!workId) {
      note.value = { severity: 'destructive', text: NOT_A_WORK }
      return
    }
    controller?.abort()
    const ours = controller = new AbortController()
    loading.value = true
    note.value = null
    try {
      const loaded = await loadTestBlurb(workId, ours.signal)
      if (ours.signal.aborted)
        return
      if (loaded.fields) {
        await keep(loaded.fields)
        note.value = { severity: 'success', text: LOADED_FROM[loaded.from] }
      }
      else {
        note.value = { severity: 'destructive', text: LOAD_FAILURES[loadFailure({ built: false, ...loaded })!] }
      }
    }
    catch (error) {
      if (!ours.signal.aborted) {
        console.error('[blurbTest] loading failed', error)
        note.value = { severity: 'destructive', text: LOAD_FAILURES.unreachable }
      }
    }
    finally {
      if (controller === ours) {
        controller = null
        loading.value = false
      }
    }
  }

  onScopeDispose(() => controller?.abort())

  return {
    fields: computed(() => fields.value),
    loading: computed(() => loading.value),
    note: computed(() => note.value),
    load,
    save: keep,
  }
}
