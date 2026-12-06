<script setup lang="ts">
import type { HideMode } from '#common'

import { deepToRaw } from '#common'

import type { BlurbTestLayers } from '../../model/blurbTest.ts'

import { ALL_LAYERS, testOptions, VERDICTS } from '../../model/blurbTest.ts'
import { shownTheme } from '../../model/theme.ts'

/**
 * Blurb display test: one work's blurb drawn as a listing draws it, under the
 * options as this page holds them, with the rules, the tag sets and every
 * other setting each switched on or off. Docked, it stays at the foot of the
 * window whatever the page shows, so a setting can be changed with the work in
 * view.
 */
const { fields, loading, note, load, save } = useBlurbTest()

const address = ref('')
const layers = reactive<BlurbTestLayers>({ ...ALL_LAYERS })
const LAYER_LABELS: Record<keyof BlurbTestLayers, string> = { rules: 'Rules', tagSets: 'Tag sets', settings: 'Other settings' }
const layerIds = { rules: useId(), tagSets: useId(), settings: useId() }
const addressId = useId()

const all = useAllOptions()
/** Bumped by every change to any option, which reading them raw doesn't track. */
const optionsChanged = ref(0)
watch(all, () => optionsChanged.value++, { deep: true })
const shown = computed(() => {
  void optionsChanged.value
  return testOptions(deepToRaw(all), layers)
})

const themeOption = useOption('theme')
const theme = computed(() => shownTheme({ chosen: themeOption.chosen.value, current: themeOption.current.value }))

const verdict = ref<HideMode | null>(null)
const verdictKey = computed(() => verdict.value ?? 'shown')

const editing = ref(false)
const docked = ref(false)

/** The docked panel keeps the foot of the page clear, so the last settings can still be scrolled to above it. */
const panel = useTemplateRef<HTMLElement>('panel')
let clearance: ResizeObserver | null = null
watch([docked, panel], ([isDocked, el]) => {
  clearance?.disconnect()
  clearance = null
  document.body.style.paddingBottom = ''
  if (!isDocked || !el)
    return
  clearance = new ResizeObserver(() => {
    document.body.style.paddingBottom = `${el.offsetHeight}px`
  })
  clearance.observe(el)
}, { flush: 'post' })
onBeforeUnmount(() => {
  clearance?.disconnect()
  document.body.style.paddingBottom = ''
})
</script>

<template>
  <div flex="~ col gap-3" data-blurb-test pt-2>
    <form flex="~ wrap items-center gap-2" @submit.prevent="load(address)">
      <label :for="addressId" class="sr-only">Work address or id</label>
      <div flex-1 min-w="[14rem]" max-w="[32rem]">
        <Input :id="addressId" v-model="address" type="text" placeholder="Work address or id" class="h-8 w-full px-2.5 text-[13px]" data-blurb-address />
      </div>
      <Button type="submit" size="sm" variant="outline" :disabled="loading" :aria-busy="loading" data-action="load-blurb">
        {{ loading ? 'Loading…' : 'Load' }}
      </Button>
    </form>
    <p v-if="note" text="[12px]" :class="note.severity === 'destructive' ? 'text-destructive' : 'text-muted-fg'" role="status" :data-load-note="note.severity">
      {{ note.text }}
    </p>

    <p v-if="docked" text="[12px] muted-fg" data-blurb-docked-note>
      Docked at the bottom of the window.
    </p>

    <Teleport to="body" :disabled="!docked">
      <section
        ref="panel"
        class="blurb-test"
        :class="{ 'blurb-test--docked': docked }"
        aria-label="Blurb display test"
        :data-docked="docked ? '' : undefined"
        data-blurb-test-panel
      >
        <div class="blurb-test__bar">
          <span v-if="fields" class="blurb-test__verdict" :data-verdict="verdictKey" role="status">{{ VERDICTS[verdictKey] }}</span>
          <div flex="~ wrap items-center gap-x-4 gap-y-1.5">
            <span v-for="(label, layer) in LAYER_LABELS" :key="layer" flex="~ items-center gap-1.5">
              <Switch :id="layerIds[layer]" v-model="layers[layer]" :data-layer="layer" />
              <label :for="layerIds[layer]" text="[12px]">{{ label }}</label>
            </span>
          </div>
          <div flex="~ items-center gap-1" ml-auto>
            <Button v-if="fields" size="sm" variant="ghost" class="!h-7 !px-2 !text-[12px]" data-action="edit-blurb" @click="editing = true">
              <span class="i-tabler-pencil" mr-1 aria-hidden="true" />Edit
            </Button>
            <Button size="sm" variant="ghost" class="!h-7 !px-2 !text-[12px]" :aria-pressed="docked" data-action="dock-blurb" @click="docked = !docked">
              <span :class="docked ? 'i-tabler-layout-bottombar-collapse' : 'i-tabler-layout-bottombar-expand'" mr-1 aria-hidden="true" />{{ docked ? 'Undock' : 'Dock' }}
            </Button>
          </div>
        </div>
        <div class="blurb-test__view">
          <BlurbTestFrame v-if="fields" :fields="fields" :options="shown" :theme="theme" @verdict="verdict = $event" />
          <p v-else text="[12.5px] muted-fg" data-blurb-empty px-3 py-4>
            Load a work to see how your settings draw its blurb.
          </p>
        </div>
      </section>
    </Teleport>

    <BlurbTestEditor v-if="fields" v-model:open="editing" :fields="fields" @save="save" />
  </div>
</template>

<style scoped>
.blurb-test {
  display: flex;
  flex-direction: column;
  overflow: hidden;
  border: 1px solid rgb(var(--color-border));
  border-radius: 9px;
  background-color: rgb(var(--color-default));
}
/* Over the foot of the pane, clear of the rail beside it from 768 px. */
.blurb-test--docked {
  position: fixed;
  z-index: 40;
  right: 0;
  bottom: 0;
  left: 0;
  max-height: 45vh;
  border-width: 1px 0 0;
  border-radius: 0;
  box-shadow: 0 -6px 18px rgb(0 0 0 / 0.18);
}
@media (min-width: 768px) {
  .blurb-test--docked {
    left: 248px;
  }
}
.blurb-test__bar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px 16px;
  padding: 6px 10px;
  border-bottom: 1px solid rgb(var(--color-hair));
}
/* Room for a touched switch's 44 px hit area, inside the panel's clipped edge and clear of the frame below. */
@media (max-width: 767.98px) {
  .blurb-test__bar {
    padding-block: 10px;
  }
}
.blurb-test__view {
  min-height: 0;
  overflow-y: auto;
  scrollbar-width: thin;
}
.blurb-test__verdict {
  display: inline-flex;
  align-items: center;
  height: 22px;
  padding: 0 9px;
  border: 1px solid rgb(var(--color-input));
  border-radius: 999px;
  font-size: 11.5px;
  font-weight: 700;
}
/* Its colour is on the edge and the tint; the words stay in the body colour, which reads on either ground. */
.blurb-test__verdict[data-verdict='collapse'] {
  border-color: rgb(var(--color-warning) / 0.45);
  background-color: rgb(var(--color-warning) / 0.1);
}
.blurb-test__verdict[data-verdict='hide'] {
  border-color: rgb(var(--color-destructive) / 0.45);
  background-color: rgb(var(--color-destructive) / 0.1);
}
</style>
