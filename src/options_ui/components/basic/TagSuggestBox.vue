<script setup lang="ts">
/**
 * The box of AO3's tag names under a tag name field, from
 * `useTagSuggestions`: the names to pick from while the field is focused, or a
 * note saying why there are none. A press in the box is held back, since it
 * would take the focus out of the field, and the box with it.
 */
defineProps<{ suggest: ReturnType<typeof useTagSuggestions> }>()
</script>

<template>
  <div v-if="suggest.shown" class="suggest" :data-suggest="suggest.box.kind" @mousedown.prevent>
    <ul v-if="suggest.box.kind === 'names'" :id="suggest.listId" role="listbox" aria-label="Suggestions" class="suggest__list">
      <li
        v-for="(option, index) in suggest.box.options"
        :id="suggest.optionId(index)"
        :key="option.name"
        role="option"
        :aria-selected="index === suggest.active"
        class="suggest__option"
        :class="{ 'ring-inset input-ring-visible': index === suggest.active }"
        @click="suggest.pick(option.name)"
      >
        <!-- v-html is safe here: `highlight` escapes the name and only ever adds <mark>. -->
        <!-- eslint-disable-next-line vue/no-v-html -->
        <span class="suggest__name" v-html="option.html" />
        <span class="suggest__kind" aria-hidden="true">canonical</span>
      </li>
    </ul>
    <p v-else-if="suggest.box.kind !== 'none'" class="suggest__note">
      {{ suggest.box.text }}
    </p>
  </div>
</template>

<style scoped>
/* Under the field and the matcher beside it; on a narrow dialog, where the
   matcher goes under the field, between the two. */
.suggest {
  flex-basis: 100%;
  order: 3;
  margin-top: -4px;
  overflow: hidden;
  border: 1px solid rgb(var(--color-border));
  border-radius: 8px;
  background-color: rgb(var(--color-default));
}
/* About seven names in sight; AO3 offers up to sixteen. */
.suggest__list {
  max-height: 204px;
  margin: 0;
  padding: 0;
  overflow-y: auto;
  list-style: none;
  scrollbar-width: thin;
}
.suggest__option {
  display: flex;
  align-items: center;
  gap: 8px;
  min-height: 28px;
  padding: 5px 10px;
  font-size: 12.5px;
  line-height: 18px;
  cursor: pointer;
}
.suggest__option + .suggest__option {
  border-top: 1px solid rgb(var(--color-hair));
}
.suggest__option:hover,
.suggest__option[aria-selected='true'] {
  background-color: var(--row-hover);
}
.suggest__name {
  min-width: 0;
}
.suggest__name :deep(mark) {
  background: none;
  color: inherit;
  font-weight: 700;
}
.suggest__kind {
  flex: none;
  margin-left: auto;
  color: rgb(var(--color-muted-fg));
  font-size: 11px;
}
.suggest__note {
  padding: 6px 10px;
  color: rgb(var(--color-muted-fg));
  font-size: 12px;
  line-height: 16px;
}
</style>
