<script setup lang="ts">
import type { SuggestDraft } from '../../composables/useTagSuggestions.ts'

/**
 * A field for one tag's name, offering AO3's spellings of any tag as it is
 * typed. `open` is whether the dialog holding it is open; each opening starts
 * the suggestions afresh. Attributes go to the input.
 */
defineOptions({ inheritAttrs: false })
const props = defineProps<{ open: boolean }>()
const name = defineModel<string>({ required: true })

const draft = ref<SuggestDraft>({ target: 'tag', matcher: 'exact', value: name.value })
watch(name, (value) => {
  draft.value.value = value
})
watch(() => draft.value.value, (value) => {
  name.value = value
})
const suggest = useTagSuggestions(draft, toRef(props, 'open'))
</script>

<template>
  <div class="tag-name-field">
    <input
      v-bind="{ ...$attrs, ...suggest.field }"
      v-model="draft.value"
      type="text"
      class="tag-name-field__input input-ring"
      autocomplete="off"
      spellcheck="false"
      @input="suggest.typed"
      @keydown="suggest.keydown"
      @focus="suggest.focus"
      @blur="suggest.blur"
    >
    <TagSuggestBox :suggest="suggest" />
  </div>
</template>

<style scoped>
.tag-name-field {
  display: flex;
  flex: 1 1 10rem;
  flex-wrap: wrap;
  gap: 8px;
  min-width: 0;
}
.tag-name-field__input {
  flex: 1 1 10rem;
  width: 100%;
  min-width: 0;
  height: 32px;
  padding: 0 10px;
  border: 1px solid rgb(var(--color-input));
  border-radius: 7px;
  background-color: rgb(var(--color-default));
  color: rgb(var(--color-default-fg));
  font-size: 13px;
}
</style>
