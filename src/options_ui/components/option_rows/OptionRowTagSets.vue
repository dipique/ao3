<script setup lang="ts">
import type { Rule, SynonymRuleFix, TagSet, TagSetAction, TagType } from '#common'

import { ruleSubject, TAG_SET_ACTIONS } from '#common'

import type { DropTarget } from '../../model/rowDrag.ts'
import type { SetDraft } from '../../model/tagSets.ts'

import { listCount } from '../../model/listView.ts'
import { dropPlace } from '../../model/rowDrag.ts'
import { RULE_ACTIONS } from '../../model/ruleEditor.ts'
import { addSlotLabel, draftProblems, findSet, fixesAt, moveSet, newRetargetConflicts, openSetDraft, OUTPUT_TYPE_CHOICES, planSetSave, retargetTarget, rulesStep, setOrderOff, setRow, shownSets, showsSlotList, synonymRuleFixes, synonymRulesIntro, withoutSet } from '../../model/tagSets.ts'

const { enabled, sets } = useOption('tagSets')
const { filters } = useOption('rules')
const defaults = useRulePriorityDefaults()

const ROW = '"order identity actions" / auto minmax(0, 1fr) auto'
const NARROW_ROW = '"order identity" "order actions" / auto minmax(0, 1fr)'

const ACTIONS = Object.entries(TAG_SET_ACTIONS).map(([value, config]) => ({ value: value as TagSetAction, label: config.label }))

const open = ref(false)
/** The set being edited, or null while adding one. */
const editingSet = shallowRef<TagSet | null>(null)
const draft = ref<SetDraft>(openSetDraft())
/** The exact rules saving would leave with no effect, once Save has been pressed and found some. */
const conflicts = shallowRef<Rule[] | null>(null)
/** What to do with each of them, by the rule itself. */
const fixes = shallowRef(new Map<Rule, SynonymRuleFix>())

/** The search over the list, which lasts for the visit and writes nothing. */
const query = ref('')
/** The sets the search keeps, each with its place in the list and what its row shows. */
const rows = computed(() => shownSets(sets.value, query.value).map(at => ({ at, ...setRow(sets.value[at]!) })))
const count = computed(() => listCount(query.value, rows.value.length, sets.value.length, ['set', 'sets']))
/** Room for the widest place number and its period, so the rows' text lines up whatever the search keeps. */
const ordinalWidth = computed(() => `${String(sets.value.length).length + 1}ch`)
const orderOff = computed(() => setOrderOff(query.value))
const orderOffId = useId()

/** Move a set `delta` places, which changes the order the sets apply in. */
function move(index: number, delta: number) {
  const next = moveSet(sets.value, index, delta)
  if (next !== sets.value)
    sets.value = next
}

/** Where a set dropped on `target` goes in the whole list, which a search may show only part of; null where it moves nothing. */
function dropAt(key: string, target: DropTarget): number | null {
  return dropPlace(Number(key), Number(target.key), target.side)
}

/** A set dragged by its grip lands beside the set it is dropped on, each keyed by its place in the list. */
const { dragging, target: dragTarget, start: startDrag, cancel: cancelDrag } = useListRowDrag((key, target) => {
  const to = dropAt(key, target)
  if (to !== null)
    move(Number(key), to - Number(key))
})
/** A change to the sets from elsewhere, or to the search, mid-drag leaves the places the drag was given meaningless. */
watch([sets, query], cancelDrag)
/** The drop to mark, which a drop that moves nothing has none of. */
const dropEdge = computed(() => {
  const key = dragging.value
  const target = dragTarget.value
  return key !== null && target && dropAt(key, target) !== null ? target : null
})

/** Where the set being edited is now; one gone from the list is saved as a new set. */
const editing = computed(() => editingSet.value ? findSet(sets.value, editingSet.value) : null)

/** The draft's action, as the table describes it; a set from a newer build may name one this build doesn't know. */
const action = computed(() => Object.hasOwn(TAG_SET_ACTIONS, draft.value.action) ? TAG_SET_ACTIONS[draft.value.action] : null)
const problems = computed(() => draftProblems(sets.value, editing.value, draft.value))
/** A new set says nothing of what it lacks until something is typed; Save is off either way. */
const typed = computed(() => draft.value.inputs.some(s => s.trim()) || draft.value.outputs.some(o => o.name.trim()))
const saveOffId = useId()
const actionId = useId()
/** What the rules prompt offers to move rules to. */
const target = computed(() => retargetTarget(draft.value))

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

function addInput() {
  draft.value.inputs.push('')
}

function removeInput(index: number) {
  draft.value.inputs.splice(index, 1)
  if (draft.value.inputs.length === 0)
    draft.value.inputs.push('')
}

function addOutput() {
  draft.value.outputs.push({ name: '', type: null })
}

function removeOutput(index: number) {
  draft.value.outputs.splice(index, 1)
  if (draft.value.outputs.length === 0)
    draft.value.outputs.push({ name: '', type: null })
}

/** What a rule the new inputs would leave with no effect says it does. */
function ruleLine(rule: Rule): string {
  const behavior = rule.behavior === 'none'
    ? 'Disabled'
    : RULE_ACTIONS.find(a => a.value === (rule.behavior ?? 'hide'))?.label ?? 'Hide Work'
  return `${behavior}: ${ruleSubject(rule)}`
}

/**
 * Save, or first list the rules that saving would leave with no effect, for an
 * action that offers to move them; a second press writes the sets and rules
 * together. Should the rules have changed meanwhile, so that one listed is
 * gone or another now conflicts, the list is shown again instead (see
 * `rulesStep`).
 */
function save() {
  if (problems.value.length > 0)
    return
  const now = newRetargetConflicts(filters.value, sets.value, editing.value, draft.value).map(at => toRaw(filters.value[at]!))
  const step = rulesStep(conflicts.value, now, fixes.value)
  fixes.value = step.fixes
  if (step.ask) {
    conflicts.value = step.ask
    return
  }
  const at = fixesAt(filters.value.map(rule => toRaw(rule)), step.fixes)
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
    anchor="tag-sets"
    :options="['tagSets']"
    title="Tag sets"
    subtitle="Change how a work's tags are shown and matched. Each set has an action, input tags and output tags. Sets apply from the top down, so a set can act on tags the sets above it added."
  >
    <div flex="~ col gap-3" pt-2>
      <ListFrame
        list-id="tag-sets"
        title="Sets"
        :count="count"
        :empty="rows.length === 0"
        add-label="Add a set"
        expandable
        @add="edit(null)"
      >
        <template #filter>
          <ListFilter v-model="query" label="Search tag sets by tag or action" placeholder="Search sets" clear-label="Clear set search" />
        </template>
        <template #empty>
          <template v-if="sets.length">
            No sets match “{{ query.trim() }}”.
          </template>
          <template v-else>
            <b>No sets yet</b>
            Add one to change how works' tags show.
          </template>
        </template>

        <ListRow
          v-for="{ at, action: label, inputs, outputs } in rows"
          :key="at"
          :row-id="at"
          :template="ROW"
          :narrow-template="NARROW_ROW"
          :lifted="dragging === String(at)"
          :drop-edge="dropEdge?.key === String(at) ? dropEdge.side : null"
        >
          <template #order>
            <!-- Below 768 px the buttons answer a touch 10 px past their edges, so
                 the grip keeps that far from them to take every press on it. -->
            <span
              class="touch-target inline-grid h-6 w-4 shrink-0 cursor-grab touch-none place-items-center lt-md:mr-2.5 hover:text-default-fg"
              title="Drag to move: sets apply from the top down"
              data-drag-handle
              aria-hidden="true"
              @pointerdown="startDrag($event, String(at))"
            >
              <span class="i-tabler-grip-vertical" text="[15px]" />
            </span>
            <button
              type="button"
              class="icon-btn"
              :aria-label="`Move set ${at + 1} up`"
              :title="orderOff ?? 'Move up: apply this set earlier'"
              :aria-describedby="orderOff ? orderOffId : undefined"
              :disabled="!!orderOff || at === 0"
              data-action="move-up"
              @click="move(at, -1)"
            >
              <span class="i-tabler-chevron-up" text="[15px]" aria-hidden="true" />
            </button>
            <button
              type="button"
              class="icon-btn"
              :aria-label="`Move set ${at + 1} down`"
              :title="orderOff ?? 'Move down: apply this set later'"
              :aria-describedby="orderOff ? orderOffId : undefined"
              :disabled="!!orderOff || at === sets.length - 1"
              data-action="move-down"
              @click="move(at, 1)"
            >
              <span class="i-tabler-chevron-down" text="[15px]" aria-hidden="true" />
            </button>
          </template>
          <span class="truncate text-[12.5px]" data-set-row>
            <span
              class="mr-1.5 inline-block text-right text-muted-fg tabular-nums"
              :style="{ minWidth: ordinalWidth }"
              data-set-part="ordinal"
            >{{ at + 1 }}.</span>
            <b data-set-part="action">{{ label }}</b>
            <span text="muted-fg">: </span>
            <span data-set-part="inputs">{{ inputs }}</span>
            <span text="muted-fg"> → </span>
            <b data-set-part="outputs">{{ outputs }}</b>
          </span>
          <template #actions>
            <div class="flex items-center gap-1">
              <button type="button" class="icon-btn" aria-label="Edit set" title="Edit set" data-action="edit-set" @click="edit(at)">
                <span class="i-tabler-pencil" text="sm" aria-hidden="true" />
              </button>
              <button type="button" class="icon-btn" aria-label="Delete set" title="Delete set" data-action="delete-set" @click="remove(at)">
                <span class="i-tabler-trash" text="sm" aria-hidden="true" />
              </button>
            </div>
          </template>
        </ListRow>
      </ListFrame>
      <span :id="orderOffId" hidden>{{ orderOff }}</span>
    </div>

    <Dialog v-model:open="open">
      <DialogContent>
        <DialogTitle>{{ editing === null ? 'Add a tag set' : 'Edit tag set' }}</DialogTitle>
        <DialogDescription class="sr-only">
          The set's action, its input tags and its output tags.
        </DialogDescription>

        <div v-if="conflicts === null" flex="~ col gap-3" data-set-step="names">
          <label :for="actionId" text="[12px]" font-semibold>Action</label>
          <Select :id="actionId" v-model="draft.action" class="self-start" data-set-field="action">
            <SelectItem v-for="choice in ACTIONS" :key="choice.value" :value="choice.value">
              {{ choice.label }}
            </SelectItem>
          </Select>
          <p v-if="action" text="[12px] muted-fg" data-set-action-description>
            {{ action.description }}
          </p>

          <span text="[12px]" font-semibold>{{ action?.inputs.displayName ?? 'Inputs' }}</span>
          <div v-for="(_, index) in draft.inputs" :key="index" flex="~ items-start gap-2">
            <TagNameField
              v-model="draft.inputs[index]!"
              :open="open"
              :aria-label="`${action?.inputs.displayName ?? 'Inputs'} ${index + 1}`"
              data-set-field="input"
            />
            <button
              v-if="showsSlotList(action?.inputs, draft.inputs.length)"
              type="button"
              class="icon-btn mt-1"
              :aria-label="`Remove ${action?.inputs.itemName ?? 'tag'} ${index + 1}`"
              :title="`Remove ${action?.inputs.itemName ?? 'tag'} ${index + 1}`"
              data-action="remove-input"
              @click="removeInput(index)"
            >
              <span class="i-tabler-x" text="sm" aria-hidden="true" />
            </button>
          </div>
          <Button v-if="!action || action.inputs.allowMultiple" variant="link" class="self-start" text="[12px]!" data-action="add-input" @click="addInput">
            {{ action ? addSlotLabel(action.inputs) : 'Add a tag' }}
          </Button>

          <span text="[12px]" font-semibold>{{ action?.outputs.displayName ?? 'Outputs' }}</span>
          <div v-for="(output, index) in draft.outputs" :key="index" flex="~ items-start gap-2 wrap">
            <TagNameField
              v-model="output.name"
              :open="open"
              :aria-label="`${action?.outputs.displayName ?? 'Outputs'} ${index + 1}`"
              data-set-field="output"
            />
            <Select
              v-if="action?.outputs.allowTagTypeMixing"
              v-model="output.type as TagType | null"
              :aria-label="`Type of ${action.outputs.itemName} ${index + 1}`"
              data-set-field="output-type"
            >
              <SelectItem v-for="choice in OUTPUT_TYPE_CHOICES" :key="choice.value ?? 'same'" :value="choice.value">
                {{ choice.label }}
              </SelectItem>
            </Select>
            <button
              v-if="showsSlotList(action?.outputs, draft.outputs.length)"
              type="button"
              class="icon-btn mt-1"
              :aria-label="`Remove ${action?.outputs.itemName ?? 'tag'} ${index + 1}`"
              :title="`Remove ${action?.outputs.itemName ?? 'tag'} ${index + 1}`"
              data-action="remove-output"
              @click="removeOutput(index)"
            >
              <span class="i-tabler-x" text="sm" aria-hidden="true" />
            </button>
          </div>
          <Button v-if="!action || action.outputs.allowMultiple" variant="link" class="self-start" text="[12px]!" data-action="add-output" @click="addOutput">
            {{ action ? addSlotLabel(action.outputs) : 'Add a tag' }}
          </Button>
        </div>

        <div v-else flex="~ col gap-3" data-set-step="rules">
          <p text="[12.5px]">
            {{ synonymRulesIntro(target) }}
          </p>
          <fieldset
            v-for="rule in conflicts"
            :key="filters.indexOf(rule)"
            flex="~ col gap-1.5"
            :data-rule-fix="filters.indexOf(rule)"
          >
            <legend text="[12.5px]" mb-1.5 font-medium>
              {{ ruleLine(rule) }}
            </legend>
            <RadioBox
              :model-value="fixes.get(rule)!"
              :aria-label="ruleLine(rule)"
              class="self-start"
              @update:model-value="setFix(rule, $event as SynonymRuleFix)"
            >
              <RadioBoxItem v-for="fix in synonymRuleFixes(target)" :key="fix.value" :value="fix.value" :label="fix.hint" :data-fix="fix.value">
                {{ fix.label }}
              </RadioBoxItem>
            </RadioBox>
          </fieldset>
        </div>

        <p v-if="problems.length && (typed || conflicts !== null)" text="[12px] destructive" data-set-problem mt-3>
          {{ problems[0] }}
        </p>
        <span v-if="problems.length" :id="saveOffId" hidden>{{ problems[0] }}</span>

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
