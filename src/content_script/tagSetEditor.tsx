import type { Options, Rule, SetDraft, SynonymRuleFix, TagListConfig, TagSetAction, TagType } from '#common'

import {
  ADDON_CLASS,
  addSlotLabel,
  conflictRuleLine,
  draftProblems,
  fixesAt,
  isExtensionContextValid,
  newRetargetConflicts,
  options,
  OUTPUT_TYPE_CHOICES,
  planSetSave,
  retargetTarget,
  rulesStep,
  showsSlotList,
  synonymRuleFixes,
  synonymRulesIntro,
  TAG_SET_ACTIONS,
  toast,
} from '#common'
import React from '#dom'

import { closeFloating, openPopover } from './contextMenu.tsx'
import { EXTENSION_RELOADED } from './extensionAlive.ts'

/**
 * The tag set editor, as a works listing opens it: the options page's Add a
 * tag set dialog, on the page itself. It shows the set's action, its input
 * and output tags, and, when saving would leave exact rules on a new synonym
 * with no effect, asks what to do with each before it writes.
 *
 * Like the text replacement editor it rides on the popover layer, is not a
 * `<form>` (Enter is wired to Save by hand) and writes nothing until Save:
 * writing a setting re-runs the content script, whose clean-up closes it.
 */

const CLASS = `${ADDON_CLASS}--set-editor`
const cx = (suffix: string): string => `${CLASS}--${suffix}`

export interface TagSetEditorOptions {
  /** The new set to start from. */
  draft: SetDraft
  /** The settings as this page run read them, which saving adds the set to. */
  tagSets: Options['tagSets']
  rules: Options['rules']
  /** Where to open, in viewport coordinates. */
  at: { x: number, y: number }
}

/** Open the editor on a new set. */
export function openTagSetEditor(opts: TagSetEditorOptions): void {
  const { tagSets, rules } = opts
  const draft: SetDraft = structuredClone(opts.draft)
  /** The rules saving would leave with no effect, once Save has been pressed and found some. */
  let conflicts: Rule[] | null = null
  let fixes = new Map<Rule, SynonymRuleFix>()

  const step = (<div class={cx('step')} />) as HTMLElement
  const problem = (<div class={cx('error')} role="alert" data-ao3e-set-problem />) as HTMLElement

  const button = (label: string, action: string, cls: string): HTMLButtonElement => {
    const el = (<button type="button" class={cx(cls)} data-ao3e-action={action}>{label}</button>) as HTMLElement as HTMLButtonElement
    return el
  }
  const backBtn = button('Back', 'back', 'back')
  const cancelBtn = button('Cancel', 'cancel', 'cancel')
  const saveBtn = button('Save', 'save', 'save')

  const action = () => Object.hasOwn(TAG_SET_ACTIONS, draft.action) ? TAG_SET_ACTIONS[draft.action] : null

  function showProblem(): void {
    const problems = draftProblems(tagSets.sets, null, draft)
    problem.textContent = problems[0] ?? ''
    problem.hidden = problems.length === 0
    saveBtn.disabled = problems.length > 0
  }

  function nameField(value: string, field: string, label: string, set: (value: string) => void): HTMLInputElement {
    const input = (<input type="text" class={cx('input')} spellcheck={false} aria-label={label} data-ao3e-set-field={field} />) as HTMLElement as HTMLInputElement
    input.value = value
    input.addEventListener('input', () => {
      set(input.value)
      showProblem()
    })
    return input
  }

  function removeButton(list: TagListConfig | undefined, index: number, field: string, remove: () => void): HTMLElement {
    const label = `Remove ${list?.itemName ?? 'tag'} ${index + 1}`
    const el = (<button type="button" class={cx('remove')} aria-label={label} title={label} data-ao3e-action={`remove-${field}`}>×</button>) as HTMLElement
    el.addEventListener('click', () => {
      remove()
      render()
    })
    return el
  }

  function addButton(list: TagListConfig | undefined, field: string, add: () => void): HTMLElement {
    const el = button(list ? addSlotLabel(list) : 'Add a tag', `add-${field}`, 'add')
    el.addEventListener('click', () => {
      add()
      render()
    })
    return el
  }

  function namesStep(): HTMLElement {
    const config = action()
    const select = (<select class={cx('input')} id={`${cx('action')}-select`} data-ao3e-set-field="action" />) as HTMLElement as HTMLSelectElement
    for (const [value, choice] of Object.entries(TAG_SET_ACTIONS))
      select.append(<option value={value}>{choice.label}</option>)
    select.value = draft.action
    select.addEventListener('change', () => {
      draft.action = select.value as TagSetAction
      render()
    })

    const inputsName = config?.inputs.displayName ?? 'Inputs'
    const inputs = draft.inputs.map((name, index) => (
      <div class={cx('slot')}>
        {nameField(name, 'input', `${inputsName} ${index + 1}`, (v) => { draft.inputs[index] = v })}
        {showsSlotList(config?.inputs, draft.inputs.length)
          ? removeButton(config?.inputs, index, 'input', () => {
              draft.inputs.splice(index, 1)
              if (draft.inputs.length === 0)
                draft.inputs.push('')
            })
          : null}
      </div>
    ))

    const outputsName = config?.outputs.displayName ?? 'Outputs'
    const outputs = draft.outputs.map((output, index) => {
      let type: HTMLElement | null = null
      if (config?.outputs.allowTagTypeMixing) {
        const choose = (<select class={cx('input')} aria-label={`Type of ${config.outputs.itemName} ${index + 1}`} data-ao3e-set-field="output-type" />) as HTMLElement as HTMLSelectElement
        for (const choice of OUTPUT_TYPE_CHOICES)
          choose.append(<option value={choice.value ?? ''}>{choice.label}</option>)
        choose.value = output.type ?? ''
        choose.addEventListener('change', () => {
          output.type = (choose.value || null) as TagType | null
          showProblem()
        })
        type = choose
      }
      return (
        <div class={cx('slot')}>
          {nameField(output.name, 'output', `${outputsName} ${index + 1}`, (v) => { output.name = v })}
          {type}
          {showsSlotList(config?.outputs, draft.outputs.length)
            ? removeButton(config?.outputs, index, 'output', () => {
                draft.outputs.splice(index, 1)
                if (draft.outputs.length === 0)
                  draft.outputs.push({ name: '', type: null })
              })
            : null}
        </div>
      )
    })

    return (
      <div class={cx('fields')} data-ao3e-set-step="names">
        <div class={cx('field')}>
          <label class={cx('label')} htmlFor={select.id}>Action</label>
          {select}
          {config ? <div class={cx('note')}>{config.description}</div> : null}
        </div>
        <div class={cx('field')}>
          <div class={cx('label')}>{inputsName}</div>
          {inputs}
          {!config || config.inputs.allowMultiple ? addButton(config?.inputs, 'input', () => draft.inputs.push('')) : null}
        </div>
        <div class={cx('field')}>
          <div class={cx('label')}>{outputsName}</div>
          {outputs}
          {!config || config.outputs.allowMultiple ? addButton(config?.outputs, 'output', () => draft.outputs.push({ name: '', type: null })) : null}
        </div>
      </div>
    ) as HTMLElement
  }

  function rulesStepView(asked: readonly Rule[]): HTMLElement {
    const target = retargetTarget(draft)
    return (
      <div class={cx('fields')} data-ao3e-set-step="rules">
        <div class={cx('intro')}>{synonymRulesIntro(target)}</div>
        {asked.map((rule) => {
          const at = rules.filters.indexOf(rule)
          return (
            <fieldset class={cx('rule')} data-ao3e-rule-fix={at}>
              <legend class={cx('label')}>{conflictRuleLine(rule)}</legend>
              {synonymRuleFixes(target).map((fix) => {
                const radio = (<input type="radio" class={cx('radio')} name={`${cx('fix')}-${at}`} value={fix.value} data-ao3e-fix={fix.value} />) as HTMLElement as HTMLInputElement
                radio.checked = fixes.get(rule) === fix.value
                radio.addEventListener('change', () => {
                  fixes = new Map(fixes).set(rule, fix.value)
                })
                return (
                  <label class={cx('choice')} title={fix.hint}>
                    {radio}
                    <span>{fix.label}</span>
                  </label>
                )
              })}
            </fieldset>
          )
        })}
      </div>
    ) as HTMLElement
  }

  function render(): void {
    step.replaceChildren(conflicts === null ? namesStep() : rulesStepView(conflicts))
    backBtn.hidden = conflicts === null
    showProblem()
  }

  /** Refuse to write, and say why, when the extension went away while the editor was open. */
  const orphaned = (): boolean => {
    if (isExtensionContextValid())
      return false
    problem.textContent = EXTENSION_RELOADED
    problem.hidden = false
    return true
  }

  /**
   * Save, or first list the rules saving would leave with no effect; a second
   * press writes the sets and rules together (see `rulesStep`).
   */
  function save(): void {
    if (orphaned() || draftProblems(tagSets.sets, null, draft).length > 0)
      return
    const now = newRetargetConflicts(rules.filters, tagSets.sets, null, draft).map(at => rules.filters[at]!)
    const next = rulesStep(conflicts, now, fixes)
    fixes = next.fixes
    if (next.ask) {
      conflicts = next.ask
      render()
      return
    }
    const at = fixesAt(rules.filters, next.fixes)
    const saved = planSetSave({ sets: tagSets.sets, rules: rules.filters }, null, draft, at, rules)
    closeFloating()
    const write: Partial<Options> = { tagSets: { ...tagSets, sets: saved.sets } }
    if (at.size > 0)
      write.rules = { ...rules, filters: saved.rules }
    void options.set(write).then(() => {
      toast('Tag set added', { type: 'success' })
    })
  }

  backBtn.addEventListener('click', () => {
    conflicts = null
    render()
  })
  cancelBtn.addEventListener('click', () => closeFloating())
  saveBtn.addEventListener('click', save)

  const body = (
    <div class={CLASS}>
      <div class={cx('title')}>Add a tag set</div>
      {step}
      {problem}
      <div class={cx('actions')}>
        {backBtn}
        {cancelBtn}
        {saveBtn}
      </div>
    </div>
  ) as HTMLElement

  body.addEventListener('keydown', (e: KeyboardEvent) => {
    if (e.key === 'Enter' && e.target instanceof HTMLInputElement && e.target.type === 'text') {
      e.preventDefault()
      save()
    }
  })

  render()
  openPopover(body, opts.at, {
    persistent: true,
    size: 'form',
    label: 'Add a tag set',
    autoFocus: saveBtn.disabled ? step.querySelector('input') : saveBtn,
  })
}
