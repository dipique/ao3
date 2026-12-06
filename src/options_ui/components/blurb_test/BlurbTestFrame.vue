<script setup lang="ts">
import type { BlurbFields, HideMode, Options } from '#common'

import { siteBundle } from '#content_script/siteExport/siteBundle.ts'
import { drawTestBlurb } from '#content_script/testBlurb.ts'

import type { Theme } from '../../model/theme.ts'

/**
 * The test blurb, drawn in a page of its own: the offline copy's skin, which
 * draws a blurb as AO3 does, and the extension's own styles with it, kept
 * apart from the options page's. Its links lead nowhere: a test blurb is to
 * look at.
 */
const props = defineProps<{ fields: BlurbFields, options: Options, theme: Theme }>()
const emit = defineEmits<{ verdict: [mode: HideMode | null] }>()

/** The frame's own page fits its blurb: no margin, no column to centre. */
const FRAME_CSS = 'body.ao3e-site{margin:0;padding:0;max-width:none}ol.work.index{margin:0;padding:0;list-style:none}'
const SRCDOC = `<!DOCTYPE html><html><head><base href="https://archiveofourown.org/"><style>${siteBundle.css}</style><style>${FRAME_CSS}</style></head><body class="ao3e-site"><ol class="work index group" data-blurb-test-list></ol></body></html>`

const frame = useTemplateRef<HTMLIFrameElement>('frame')
const height = ref(0)
let list: Element | null = null
let resized: ResizeObserver | null = null

function draw() {
  if (!list)
    return
  list.ownerDocument.documentElement.dataset.ao3eTheme = props.theme
  emit('verdict', drawTestBlurb(list, props.fields, props.options))
}

/** The frame's page is ready: each time it loads, which moving the frame in the page makes it do again. */
function loaded() {
  const doc = frame.value?.contentDocument
  list = doc?.querySelector('[data-blurb-test-list]') ?? null
  if (!doc || !list)
    return
  doc.addEventListener('click', (event) => {
    if ((event.target as Element | null)?.closest?.('a[href]'))
      event.preventDefault()
  })
  resized?.disconnect()
  resized = new ResizeObserver(() => {
    height.value = doc.documentElement.scrollHeight
  })
  resized.observe(doc.body)
  draw()
}

watch(() => [props.fields, props.options, props.theme], draw)
onBeforeUnmount(() => resized?.disconnect())
</script>

<template>
  <iframe
    ref="frame"
    :srcdoc="SRCDOC"
    title="Test blurb"
    class="block w-full border-0"
    :style="{ height: `${height}px` }"
    data-blurb-test-frame
    @load="loaded"
  />
</template>
