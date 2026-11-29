<script setup lang="ts">
import type { Rule, SynonymRuleFix, TagSet } from '#common'

import { ruleSubject, tagNameKey } from '#common'

import type { SetDraft } from '../../model/tagConsolidation.ts'

import { RULE_ACTIONS } from '../../model/ruleEditor.ts'
import { draftProblems, fixesAt, newSynonymConflicts, openSetDraft, planSetSave, setRow, SYNONYM_RULE_FIXES, withoutSet } from '../../model/tagConsolidation.ts'

const { enabled, sets } = useOption('tagConsolidation')
const { filters } = useOption('rules')
const defaults = useRulePriorityDefaults()

const ROW = '"identity actions" / minmax(0, 1fr) auto'
const NARROW_ROW = '"identity" "actions" / minmax(0, 1fr)'

const open = ref(false)
/** The set being edited, or null while adding one. */
const editingSet = shallowRef<TagSet | null>(null)
const draft = ref<SetDraft>(openSetDraft())
/** The exact rules saving would leave with no effect, once Save has been pressed and found some. */
const conflicts = shallowRef<Rule[] | null>(null)
/** What to do with each of them, by the rule itself. */
const fixes = shallowRef(new Map<Rule, SynonymRuleFix>())

/**
 * Where the set being edited is now: the sets can change while the dialog is
 * open, through sync or another page. A set gone from the list is found by its
 * prime, and one not found at all is saved as a new set.
 */
const editing = computed(() => {
  const set = editingSet.value
  if (!set)
    return null
  const at = sets.value.indexOf(set)
  if (at !== -1)
    return at
  const byPrime = sets.value.findIndex(s => tagNameKey(s.prime) === tagNameKey(set.prime))
  return byPrime === -1 ? null : byPrime
})

const problems = computed(() => draftProblems(sets.value, editing.value, draft.value))
/** A new set says nothing of what it lacks until something is typed; Save is off either way. */
const typed = computed(() => !!draft.value.prime.trim() || draft.value.synonyms.some(s => s.trim()))
const saveOffId = useId()
const primeId = useId()

function edit(index: number | null) {
  const set = index === null ? undefined : sets.value[index]
  editingSet.value = set ? toRaw(set) : null
  draft.value = openSetDraft(set)
  conflicts.value = null
  fixes.value = new Map()
  open.value = true
}

function remove(index: number) {
  sets.value = withoutSet(sets.value, index)
}

function addSynonym() {
  draft.value.synonyms.push('')
}

function removeSynonym(index: number) {
  draft.value.synonyms.splice(index, 1)
  if (draft.value.synonyms.length === 0)
    draft.value.synonyms.push('')
}

/** What a rule the new synonyms would leave with no effect says it does. */
function ruleLine(rule: Rule): string {
  const action = rule.behavior === 'none'
    ? 'Disabled'
    : RULE_ACTIONS.find(a => a.value === (rule.behavior ?? 'hide'))?.label ?? 'Hide Work'
  return `${action}: ${ruleSubject(rule)}`
}

/** List the rules saving would leave with no effect, each pointed at the prime unless the reader picks otherwise. */
function askAboutRules(): boolean {
  const found = newSynonymConflicts(filters.value, sets.value, editing.value, draft.value).map(at => toRaw(filters.value[at]!))
  if (found.length === 0)
    return false
  conflicts.value = found
  fixes.value = new Map(found.map(rule => [rule, fixes.value.get(rule) ?? 'retarget']))
  return true
}

/**
 * Save, or first list the rules that saving would leave with no effect; a
 * second press writes the sets and rules together. Should the rules have
 * changed meanwhile, so that one listed is gone or another now conflicts, the
 * list is shown again instead.
 */
function save() {
  if (problems.value.length > 0)
    return
  if (conflicts.value === null) {
    if (askAboutRules())
      return
  }
  else {
    const now = newSynonymConflicts(filters.value, sets.value, editing.value, draft.value).map(at => toRaw(filters.value[at]!))
    if (now.length !== conflicts.value.length || now.some(rule => !fixes.value.has(rule))) {
      askAboutRules()
      return
    }
  }
  const at = fixesAt(filters.value.map(rule => toRaw(rule)), fixes.value)
  const next = planSetSave({ sets: sets.value, rules: filters.value }, editing.value, draft.value, at, defaults.value)
  sets.value = next.sets
  if (at.size > 0)
    filters.value = next.rules
  open.value = false
}

function back() {
  conflicts.value = null
}

function setFix(rule: Rule, fix: SynonymRuleFix) {
  fixes.value = new Map(fixes.value).set(rule, fix)
}
</script>

<template>
  <OptionRowCollapsable
    v-model:open="enabled"
    anchor="tag-consolidation"
    :options="['tagConsolidation']"
    title="Tag consolidation"
    subtitle="Treat several tags as one. Each set names a prime tag and its synonyms: wherever a work carries a synonym, it shows the prime instead, and rules see only the prime."
  >
    <div flex="~ col gap-3" pt-2>
      <ListFrame
        list-id="tag-consolidation"
        title="Tag sets"
        :count="sets.length ? String(sets.length) : 'none yet'"
        :empty="sets.length === 0"
        add-label="Add a set"
        @add="edit(null)"
      >
        <template #empty>
          <b>No sets yet</b>
          Add one to show several tags as one.
        </template>

        <ListRow
          v-for="(set, index) in sets"
          :key="index"
          :row-id="index"
          :template="ROW"
          :narrow-template="NARROW_ROW"
        >
          <span class="truncate text-[12.5px]" data-set-row>
            <b data-set-part="prime">{{ setRow(set).prime }}</b>
            <span text="muted-fg"> ← </span>
            <span data-set-part="synonyms">{{ setRow(set).synonyms }}</span>
          </span>
          <template #actions>
            <div class="flex items-center gap-1">
              <button type="button" class="icon-btn" aria-label="Edit set" title="Edit set" data-action="edit-set" @click="edit(index)">
                <span class="i-tabler-pencil" text="sm" aria-hidden="true" />
              </button>
              <button type="button" class="icon-btn" aria-label="Delete set" title="Delete set" data-action="delete-set" @click="remove(index)">
                <span class="i-tabler-trash" text="sm" aria-hidden="true" />
              </button>
            </div>
          </template>
        </ListRow>
      </ListFrame>
    </div>

    <Dialog v-model:open="open">
      <DialogContent>
        <DialogTitle>{{ editing === null ? 'Add a tag set' : 'Edit tag set' }}</DialogTitle>
        <DialogDescription class="sr-only">
          The prime tag, and the synonym tags it stands for.
        </DialogDescription>

        <div v-if="conflicts === null" flex="~ col gap-3" data-set-step="names">
          <label :for="primeId" text="[12px]" font-semibold>Prime tag</label>
          <TagNameField :id="primeId" v-model="draft.prime" :open="open" placeholder="The tag to show" data-set-field="prime" />
          <span text="[12px]" font-semibold>Synonyms</span>
          <div v-for="(_, index) in draft.synonyms" :key="index" flex="~ items-start gap-2">
            <TagNameField
              v-model="draft.synonyms[index]!"
              :open="open"
              placeholder="A tag it stands for"
              :aria-label="`Synonym ${index + 1}`"
              data-set-field="synonym"
            />
            <button type="button" class="icon-btn mt-1" aria-label="Remove synonym" title="Remove synonym" data-action="remove-synonym" @click="removeSynonym(index)">
              <span class="i-tabler-x" text="sm" aria-hidden="true" />
            </button>
          </div>
          <Button variant="link" class="self-start" text="[12px]!" data-action="add-synonym" @click="addSynonym">
            Add a synonym
          </Button>
          <p v-if="problems.length && typed" text="[12px] destructive" data-set-problem>
            {{ problems[0] }}
          </p>
          <span v-if="problems.length" :id="saveOffId" hidden>{{ problems[0] }}</span>
        </div>

        <div v-else flex="~ col gap-3" data-set-step="rules">
          <p text="[12.5px]">
            These rules match a tag that is becoming a synonym, so they would no longer do anything.
          </p>
          <fieldset
            v-for="rule in conflicts"
            :key="filters.indexOf(rule)"
            flex="~ col gap-1"
            :data-rule-fix="filters.indexOf(rule)"
          >
            <legend text="[12.5px]" font-medium>
              {{ ruleLine(rule) }}
            </legend>
            <RekaRadioGroupRoot
              :model-value="fixes.get(rule)"
              :aria-label="ruleLine(rule)"
              flex="~ wrap gap-3"
              @update:model-value="setFix(rule, $event as SynonymRuleFix)"
            >
              <label v-for="fix in SYNONYM_RULE_FIXES" :key="fix.value" flex="~ items-center gap-1" text="[12.5px]">
                <RekaRadioGroupItem :value="fix.value" :data-fix="fix.value" class="radio-dot input-ring" />
                {{ fix.label }}
              </label>
            </RekaRadioGroupRoot>
          </fieldset>
        </div>

        <div flex="~ justify-end gap-2" mt-4>
          <Button v-if="conflicts !== null" variant="outline" size="sm" class="mr-auto" data-action="back" @click="back">
            Back
          </Button>
          <RekaDialogClose as-child>
            <Button variant="outline" size="sm">
              Cancel
            </Button>
          </RekaDialogClose>
          <Button
            size="sm"
            :disabled="problems.length > 0"
            :aria-describedby="problems.length ? saveOffId : undefined"
            data-action="save"
            @click="save"
          >
            Save
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  </OptionRowCollapsable>
</template>

<style scoped>
.radio-dot {
  width: 14px;
  height: 14px;
  border: 1px solid rgb(var(--color-input));
  border-radius: 999px;
  background-color: rgb(var(--color-default));
}
.radio-dot[data-state='checked'] {
  border: 4px solid rgb(var(--color-primary));
}
</style>
