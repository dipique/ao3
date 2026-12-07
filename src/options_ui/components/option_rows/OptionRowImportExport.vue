<script setup lang="ts">
import { useFileDialog } from '@vueuse/core'

import { api, BLURB_DATA_PREFIX, BLURB_INDEX_KEY, BLURB_PREFIX, CHAPTER_DATES_PREFIX, filterWithInvert, LIST_MISSES_PREFIX, LIST_PREFIX, missesAnImportDrops, moveLegacyMaps, saveAs, storageKeys, toast, withLegacyMapsSplit, withLegacyTagSetsConverted } from '#common'
import { WORK_TEXT_INDEX_KEY, WORK_TEXT_PREFIX } from '#content_script/siteExport/workText.js'

/**
 * Keys no variant exports, whatever else it takes.
 *
 * Cached work text is an order of magnitude larger than everything else in
 * `storage.local` put together, so a file carrying it would be hundreds of
 * megabytes of other people's fic — built here, in the options page, by
 * stringifying the lot. It is also the one thing in storage that can always be
 * fetched again, which is what makes leaving it out safe as well as necessary.
 */
const NEVER_EXPORTED: readonly string[] = [WORK_TEXT_PREFIX, WORK_TEXT_INDEX_KEY]

/**
 * Which storage keys each variant takes, by prefix; an empty list means
 * everything that isn't in {@link NEVER_EXPORTED}. The cache takes the stored
 * blurbs with it: its lists hold only work keys, and a file of lists without the
 * blurbs they name would import as lists of nothing.
 */
const EXPORT_VARIANTS = [{
  kind: 'all',
  fileSuffix: '',
  keyPrefixes: [] as string[],
  title: 'Export all',
  subtitle: 'Recommended for backup',
}, {
  kind: 'options',
  fileSuffix: '_options',
  keyPrefixes: ['option.'],
  title: 'Export options only',
  subtitle: 'Recommended for sharing with others',
}, {
  kind: 'cache',
  fileSuffix: '_cache',
  keyPrefixes: ['cache.', LIST_PREFIX, LIST_MISSES_PREFIX, CHAPTER_DATES_PREFIX, BLURB_PREFIX, BLURB_DATA_PREFIX, BLURB_INDEX_KEY],
  title: 'Export cache only',
  subtitle: 'Not generally useful/recommended',
}] as const

/**
 * Option keys holding rule lists. On export we add a legacy `invert` flag to
 * each rule mirroring its `behavior`, so the file still force-shows correctly if
 * loaded by the original (upstream) extension, which reads `invert` rather than
 * `behavior`. Importing an upstream file is handled the other way round, by the
 * migrations (see {@link filterFromInvert}).
 */
const FILTER_OPTION_KEYS = ['option.rules']

function addInvertFlags(items: Record<string, any>): Record<string, any> {
  const out = { ...items }
  for (const key of FILTER_OPTION_KEYS) {
    const opt = out[key]
    if (opt && Array.isArray(opt.filters))
      out[key] = { ...opt, filters: opt.filters.map(filterWithInvert) }
  }
  return out
}

const { open: startImport, onChange: onImportFilesChanged } = useFileDialog({
  accept: 'application/json',
  multiple: false,
})

const sizeUsed = ref('')

/** Names the Export menu's parts, so each variant reads as its title, described by its note. */
const menuId = useId()

onMounted(async () => {
  sizeUsed.value = (new TextEncoder().encode(
    Object.entries(await browser.storage.local.get())
      .map(([key, value]) => key + JSON.stringify(value))
      .join(''),
  ).length / 1024).toFixed(2)
})

onImportFilesChanged((files) => {
  if (!files || files.length === 0) {
    toast('No file selected', { type: 'error' })
    return
  }

  const file = files[0]!
  const reader = new FileReader()
  reader.onload = (e) => {
    const text = e.target!.result! as string
    const obj = JSON.parse(text) as { [key: string]: unknown }
    const items = withLegacyMapsSplit(withLegacyTagSetsConverted(obj, name => `option.${name}`))
    // A list still stored as an older build kept it goes to its key first:
    // moved after the file is written, it could take the place of the file's.
    moveLegacyMaps(browser.storage.local).then(async () => {
      await browser.storage.local.set(items)
      const stale = missesAnImportDrops(items)
      if (stale.length)
        await browser.storage.local.remove(stale)
      await api.runMigrations.sendToBackground()
    }).catch((e) => {
      toast('Failed to import data; see console for details', { type: 'error' })
      console.error(e)
    })
  }
  reader.readAsText(file)
})

/** Whether a storage key belongs in a file this variant writes. */
function exported(key: string, keyPrefixes: readonly string[]): boolean {
  if (NEVER_EXPORTED.some(prefix => key.startsWith(prefix)))
    return false
  return keyPrefixes.length === 0 || keyPrefixes.some(prefix => key.startsWith(prefix))
}

/**
 * The chosen keys and their values: named first and read second, so the work
 * text is never brought into this page at all.
 */
async function readExported(keyPrefixes: readonly string[]): Promise<Record<string, unknown>> {
  const keys = (await storageKeys()).filter(key => exported(key, keyPrefixes))
  return keys.length ? await browser.storage.local.get(keys) : {}
}

async function startExport({ keyPrefixes, fileSuffix }: typeof EXPORT_VARIANTS[number]): Promise<void> {
  let items = await readExported(keyPrefixes)
  items = addInvertFlags(items)
  const now = new Date()
  const time = `${now.toISOString().slice(0, 10)}_${now.toISOString().slice(11, 19).replace(/:/g, '-')}`
  const name = `AO3-Enhancements${fileSuffix}_${time}.json`
  const blob = new Blob([JSON.stringify(items, null, 2)], {
    type: 'application/json',
  })
  saveAs(blob, name)
}
</script>

<template>
  <OptionRow
    anchor="import-export"
    title="Import &amp; export your settings"
    :subtitle="`Save every setting, rule and mark to a file, or load one back in. ~${sizeUsed}kB in use.`"
  >
    <div flex="~ row wrap items-center justify-end gap-2">
      <button type="button" class="outline-btn" data-action="import" @click.prevent="startImport()">
        <span class="i-tabler-upload" text="[14px]" aria-hidden="true" />
        Import
      </button>
      <DropdownMenu :modal="false">
        <DropdownMenuTrigger>
          <button type="button" class="outline-btn" data-action="export">
            <span class="i-tabler-download" text="[14px]" aria-hidden="true" />
            Export
            <span class="i-tabler-chevron-down" text="[13px]" aria-hidden="true" />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" :aria-describedby="`${menuId}-never`" class="w-[330px] p-[5px]">
          <RekaDropdownMenuItem
            v-for="(variant, i) in EXPORT_VARIANTS"
            :key="variant.fileSuffix"
            :aria-labelledby="`${menuId}-${i}`"
            :aria-describedby="`${menuId}-${i}-note`"
            :data-action="variant.kind"
            class="flex flex-col cursor-pointer select-none items-start gap-[3px] rounded-[7px] px-[11px] py-[9px] input-ring data-[highlighted]:bg-[var(--row-hover)]"
            @select="startExport(variant)"
          >
            <span :id="`${menuId}-${i}`" text="[12.5px]" font-semibold>{{ variant.title }}</span>
            <span :id="`${menuId}-${i}-note`" text="[11.5px] muted-fg" leading-4>{{ variant.subtitle }}</span>
          </RekaDropdownMenuItem>
          <p
            :id="`${menuId}-never`"
            class="mt-1 border-t border-hair border-t-solid px-[11px] pb-[5px] pt-2 text-[11px] text-muted-fg leading-[15px]"
          >
            Cached work text is never in any of the three: it is an order of magnitude larger than everything else, and can always be fetched again.
          </p>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  </OptionRow>
</template>
