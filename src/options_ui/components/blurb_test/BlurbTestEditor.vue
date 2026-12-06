<script setup lang="ts">
import type { BlurbFields } from '#common'

import { CATEGORY_CLASSES, RATING_CLASSES, WARNING_NAMES } from '#common'

import type { BlurbDraft } from '../../model/blurbTest.ts'

import { draftFromFields, draftProblems, fieldsFromDraft } from '../../model/blurbTest.ts'

/**
 * The test blurb's edit view: everything on a blurb that a rule, tag set or
 * setting reads, each list one entry a line.
 */
const props = defineProps<{ fields: BlurbFields }>()
const emit = defineEmits<{ save: [fields: BlurbFields] }>()
const open = defineModel<boolean>('open', { required: true })

const RATINGS = Object.keys(RATING_CLASSES)
const CATEGORIES = Object.keys(CATEGORY_CLASSES)

/** The tag lists, each with its label. */
const TAG_LISTS = [
  ['fandoms', 'Fandoms'],
  ['relationships', 'Relationships'],
  ['characters', 'Characters'],
  ['freeforms', 'Additional tags'],
] as const satisfies readonly (readonly [keyof BlurbDraft, string])[]

/** The numbers, each with its label. */
const NUMBERS = [
  ['words', 'Words'],
  ['chapters', 'Chapters'],
  ['total', 'Of'],
  ['kudos', 'Kudos'],
  ['hits', 'Hits'],
] as const satisfies readonly (readonly [keyof BlurbDraft, string])[]

const draft = ref<BlurbDraft>(draftFromFields(props.fields))
watch(open, (now) => {
  if (now)
    draft.value = draftFromFields(props.fields)
})

const problems = computed(() => draftProblems(draft.value))
const ids = { workId: useId(), title: useId(), authors: useId(), series: useId(), rating: useId(), problem: useId() }
const listIds = Object.fromEntries(TAG_LISTS.map(([key]) => [key, useId()])) as Record<typeof TAG_LISTS[number][0], string>
const numberIds = Object.fromEntries(NUMBERS.map(([key]) => [key, useId()])) as Record<typeof NUMBERS[number][0], string>

function save() {
  if (problems.value.length)
    return
  emit('save', fieldsFromDraft(props.fields, draft.value))
  open.value = false
}
</script>

<template>
  <Dialog v-model:open="open">
    <DialogContent sections data-blurb-editor>
      <div class="editor__head">
        <RekaDialogTitle class="editor__title font-serif">
          Edit the test blurb
        </RekaDialogTitle>
        <DialogDescription class="sr-only">
          The work's id, title, authors, series, tags and numbers, as the blurb shows them.
        </DialogDescription>
      </div>

      <div class="editor__body">
        <DialogField label="Work id" :label-for="ids.workId">
          <input :id="ids.workId" v-model="draft.workId" type="text" inputmode="numeric" class="text-field input-ring" data-blurb-field="workId">
        </DialogField>
        <DialogField label="Title" :label-for="ids.title">
          <input :id="ids.title" v-model="draft.title" type="text" class="text-field input-ring" data-blurb-field="title">
        </DialogField>
        <DialogField label="Authors" :label-for="ids.authors">
          <template #default="{ helpId }">
            <label class="check" mb-1.5>
              <input v-model="draft.anonymous" type="checkbox" class="input-ring" data-blurb-field="anonymous">
              Anonymous
            </label>
            <textarea
              :id="ids.authors"
              v-model="draft.authors"
              rows="2"
              class="text-area input-ring"
              :disabled="draft.anonymous"
              :aria-describedby="helpId"
              spellcheck="false"
              data-blurb-field="authors"
            />
          </template>
          <template #help>
            One a line: a user name, or Pseud (user).
          </template>
        </DialogField>
        <DialogField label="Series" :label-for="ids.series">
          <template #default="{ helpId }">
            <textarea :id="ids.series" v-model="draft.series" rows="2" class="text-area input-ring" :aria-describedby="helpId" spellcheck="false" data-blurb-field="series" />
          </template>
          <template #help>
            One a line, as Name (series id).
          </template>
        </DialogField>
        <DialogField label="Rating" :label-for="ids.rating">
          <select :id="ids.rating" v-model="draft.rating" class="text-field input-ring" data-blurb-field="rating">
            <option value="">
              None
            </option>
            <option v-for="rating in RATINGS" :key="rating" :value="rating">
              {{ rating }}
            </option>
          </select>
        </DialogField>
        <DialogField label="Warnings">
          <div class="checks" role="group" aria-label="Warnings" data-blurb-field="warnings">
            <label v-for="name in WARNING_NAMES" :key="name" class="check">
              <input v-model="draft.warnings" type="checkbox" :value="name" class="input-ring">
              {{ name }}
            </label>
          </div>
        </DialogField>
        <DialogField label="Categories">
          <div class="checks" role="group" aria-label="Categories" data-blurb-field="categories">
            <label v-for="name in CATEGORIES" :key="name" class="check">
              <input v-model="draft.categories" type="checkbox" :value="name" class="input-ring">
              {{ name }}
            </label>
          </div>
        </DialogField>
        <DialogField v-for="[key, label] in TAG_LISTS" :key="key" :label="label" :label-for="listIds[key]">
          <template #default="{ helpId }">
            <textarea :id="listIds[key]" v-model="draft[key]" rows="3" class="text-area input-ring" :aria-describedby="helpId" spellcheck="false" :data-blurb-field="key" />
          </template>
          <template #help>
            One a line.
          </template>
        </DialogField>
        <DialogField label="Numbers">
          <div class="numbers">
            <label v-for="[key, label] in NUMBERS" :key="key" :for="numberIds[key]" class="number">
              <span>{{ label }}</span>
              <input :id="numberIds[key]" v-model="draft[key]" type="text" inputmode="numeric" class="text-field input-ring" :data-blurb-field="key">
            </label>
          </div>
        </DialogField>
      </div>

      <div class="editor__foot">
        <p v-if="problems.length" :id="ids.problem" text="[12px] destructive" data-blurb-problem mr-auto>
          {{ problems[0] }}
        </p>
        <span v-else mr-auto />
        <RekaDialogClose as-child>
          <Button variant="outline" size="sm">
            Cancel
          </Button>
        </RekaDialogClose>
        <Button
          size="sm"
          :disabled="problems.length > 0"
          :aria-describedby="problems.length ? ids.problem : undefined"
          data-action="save-blurb"
          @click="save"
        >
          Save
        </Button>
      </div>
    </DialogContent>
  </Dialog>
</template>

<style scoped>
.editor__head {
  display: flex;
  align-items: center;
  /* Room on the right for the dialog's own close button. */
  padding: 16px 48px 12px 18px;
}
.editor__title {
  color: rgb(var(--color-brand-fg));
  font-size: 19px;
}
.editor__body {
  min-height: 0;
  flex: 1;
  overflow-y: auto;
  padding: 2px 18px 6px;
  scrollbar-width: thin;
}
.editor__foot {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  padding: 12px 18px 16px;
  border-top: 1px solid rgb(var(--color-hair));
}
.text-field,
.text-area {
  width: 100%;
  min-width: 0;
  padding: 0 10px;
  border: 1px solid rgb(var(--color-input));
  border-radius: 7px;
  background-color: rgb(var(--color-default));
  color: rgb(var(--color-default-fg));
  font-size: 13px;
}
.text-field {
  height: 32px;
}
.text-area {
  display: block;
  padding: 6px 10px;
  line-height: 18px;
  resize: vertical;
}
.text-area:disabled {
  opacity: 0.5;
}
.checks {
  display: flex;
  flex-wrap: wrap;
  gap: 4px 14px;
  padding-top: 5px;
}
.check {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 12.5px;
}
.numbers {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(6.5rem, 1fr));
  gap: 8px;
}
.number {
  display: flex;
  flex-direction: column;
  gap: 3px;
  color: rgb(var(--color-muted-fg));
  font-size: 11.5px;
}
</style>
