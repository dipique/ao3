import type { BlurbMeta, cache, Language, Rule, RuleColors, RuleTarget, StoredList, TagType as TagTypeT } from '#common'

import { BLURB_INDEX_KEY, blurbDataKey, blurbKey, createDefaultMarks, DEFAULT_RULE_COLORS, filterFromInvert, isTagTarget, LEGACY_SNAPSHOTS_KEY, legacyMarkIcon, MARKS_VERSION, migratedBlurbMeta, normalizeMarkOrder, packIds, planLanguageHideRetirement, planLegacyMigration, planTagSetMigration, RULE_TARGETS, TagType, unpackIds } from '#common'

import { reconcileSavedLists, refileListings, splitDateFilters } from './savedLists.ts'
import { migrateReadRecords } from './trackedRecords.ts'

/** The pre-merge `hideAuthors` filter shape. */
interface LegacyAuthorFilter { userId: string, pseud?: string, behavior?: Rule['behavior'], color?: string }
/** The pre-merge `hideTags` filter shape. */
interface LegacyTagFilter { name: string, type?: TagTypeT, matcher: Rule['matcher'], behavior?: Rule['behavior'], color?: string }
/** The pre-merge `hideWorks` / `hideSeries` filter shape. */
interface LegacyEntityFilter { value: string, matcher: Rule['matcher'], behavior?: Rule['behavior'], color?: string }
/** The pre-merge shape shared by all four lists. */
interface LegacyList<F> { enabled?: boolean, filters?: F[], defaultHighlightColor?: string }

export async function migrate() {
  // Removed in 0.4.0
  await browser.storage.local.remove([
    'cache.kudosChecked',
    'cache.workPagesChecked',
    'cache.kudosGiven',
    'cache.bookmarked',
    'cache.subscribed',
  ])

  // In 0.5.0 we changed chapterDates to no longer be jsoned
  const key = `cache.chapterDates` as cache.Id
  const { [key]: val } = await browser.storage.local.get(key)
  if (typeof val === 'string') {
    const parsed = JSON.parse(val)
    await browser.storage.local.set({ [key]: parsed })
  }

  // In 0.5.0 we changed how hideWorks stores data
  const data = await browser.storage.local.get([
    'option.hideAuthors',
    'option.hideAuthorsList',
    'option.hideCrossovers',
    'option.hideCrossoversMaxFandoms',
    'option.hideLanguages',
    'option.hideLanguagesList',
    'option.hideTags',
    'option.hideTagsAllowList',
    'option.hideTagsDenyList',
  ])
  if (typeof data['option.hideAuthors'] === 'boolean') {
    const list = JSON.parse(data['option.hideAuthorsList']) as unknown
    const filters: LegacyAuthorFilter[] = Array.isArray(list)
      ? list.map(l => ({
          userId: l,
        }))
      : []
    await browser.storage.local.set({
      'option.hideAuthors': { enabled: data['option.hideAuthors'], filters },
    })
    await browser.storage.local.remove(['option.hideAuthorsList'])
  }
  if (typeof data['option.hideCrossovers'] === 'boolean') {
    const maxFandoms = data['option.hideCrossoversMaxFandoms']
    await browser.storage.local.set({
      'option.hideCrossovers': { enabled: data['option.hideCrossovers'], maxFandoms },
    })
    await browser.storage.local.remove(['option.hideCrossoversMaxFandoms'])
  }
  if (typeof data['option.hideLanguages'] === 'boolean') {
    const list = JSON.parse(data['option.hideLanguagesList']) as { text: string, value: string }[]
    const show: Language[] = Array.isArray(list)
      ? list.map(l => ({ label: l.text, value: l.value }))
      : []
    await browser.storage.local.set({
      'option.hideLanguages': { enabled: data['option.hideLanguages'], show },
    })
    await browser.storage.local.remove(['option.hideLanguagesList'])
  }
  if (typeof data['option.hideTags'] === 'boolean') {
    type OldTagType = 'fandom' | 'warning' | 'category' | 'relationship' | 'character' | 'freeform' | 'unknown'
    const oldTypeToNewType = (old: OldTagType) => {
      switch (old) {
        case 'fandom': return TagType.Fandom
        case 'warning': return TagType.ArchiveWarning
        case 'category': return TagType.Category
        case 'relationship': return TagType.Relationship
        case 'character': return TagType.Character
        case 'freeform': return TagType.Freeform
        default: return undefined
      }
    }
    const denyList = JSON.parse(data['option.hideTagsDenyList']) as ({ tag: string, type: OldTagType } | string)[]
    const allowList = JSON.parse(data['option.hideTagsAllowList']) as ({ tag: string, type: OldTagType } | string)[]
    const filters: (LegacyTagFilter & { invert?: boolean })[] = []
    if (Array.isArray(denyList)) {
      filters.push(...denyList.map(l => ({
        name: typeof l === 'string' ? l : l.tag,
        type: oldTypeToNewType(typeof l === 'string' ? 'unknown' : l.type),
        matcher: 'exact' as const,
      })))
    }
    if (Array.isArray(allowList)) {
      filters.push(...allowList.map(l => ({
        name: typeof l === 'string' ? l : l.tag,
        type: oldTypeToNewType(typeof l === 'string' ? 'unknown' : l.type),
        matcher: 'exact' as const,
        invert: true,
      })))
    }
    await browser.storage.local.set({
      'option.hideTags': { enabled: data['option.hideTags'], filters },
    })
    await browser.storage.local.remove(['option.hideTagsAllowList', 'option.hideTagsDenyList'])
  }

  // In 0.5.0 we stopped JSONing
  const theme = await browser.storage.local.get(['option.theme'])
  if (typeof theme['option.theme'] === 'string') {
    const parsed = JSON.parse(theme['option.theme'])
    await browser.storage.local.set({ 'option.theme': parsed })
  }
  const user = await browser.storage.local.get(['option.user'])
  if (typeof user['option.user'] === 'string') {
    const parsed = JSON.parse(user['option.user'])
    if (typeof parsed === 'object' && parsed !== null && 'username' in parsed) {
      await browser.storage.local.set({ 'option.user': { userId: parsed.username } })
    }
    else {
      await browser.storage.local.set({ 'option.user': {} })
    }
  }

  // 0.5.4 had a bug where tag filters were not being migrated correctly
  // https://github.com/jsmnbom/ao3-enhancements/issues/75
  // Unfortunately the code deleted the old filters so we can't fix it now
  // But we can clean up the options so that the rest of the code at least will work again
  if (typeof data['option.hideTags'] === 'object' && Array.isArray(data['option.hideTags'].filters) && data['option.hideTags'].filters.length > 0) {
    if (data['option.hideTags'].filters.some((f: any) => f.matcher === 'exact' && f.name === undefined)) {
      await browser.storage.local.set({
        'option.hideTags': {
          enabled: data['option.hideTags'].enabled,
          filters: data['option.hideTags'].filters.filter((f: any) => {
            return f.matcher === 'exact' && f.name !== undefined
          }),
        },
      })
    }
  }

  // Tag and author filters moved from a boolean `invert` flag to a `behavior`
  // field (which also introduces 'highlight'). `filterFromInvert` maps any
  // leftover `invert` onto `behavior` without overriding an existing behavior,
  // and is idempotent on filters that have none — so re-running after conversion
  // is a no-op. This is also the path that normalises upstream-shaped data on
  // import (the import flow runs these migrations after loading the file).
  for (const key of ['option.hideTags', 'option.hideAuthors', 'option.hideWorks', 'option.hideSeries'] as const) {
    const stored = (await browser.storage.local.get(key))[key] as
      { enabled: boolean, filters: Array<Record<string, unknown>> } | undefined
    if (stored && Array.isArray(stored.filters) && stored.filters.some(f => 'invert' in f)) {
      const filters = stored.filters.map(f => filterFromInvert(f))
      await browser.storage.local.set({ [key]: { ...stored, filters } })
    }
  }

  await migrateRules()
  await migrateWorkMarks()
  await migrateMarkHideMode()
  await retireLanguageHiding()
  await migrateSearchSnapshots()
  // Last, over the stored lists in their current layout: entries that aren't
  // tracked leave `trackedLists` for saved-list records, and every list gets a
  // record. Then what was kept under an address the key no longer gives is
  // refiled at the one it gives, over those records, and a filtered listing's
  // copy kept with its date filter in its address has it moved apart. Running
  // any of them again changes nothing.
  await reconcileSavedLists()
  await refileListings()
  await splitDateFilters()
  // After the saved lists are in step, so the copies the records move onto are the ones kept.
  await migrateReadRecords()
  await migrateTagSets()
}

/**
 * The four filter lists (`hideTags`, `hideAuthors`, `hideWorks`, `hideSeries`)
 * became one Rules list, where what a rule matches is a `target` field rather
 * than which list it lives in. Each list's `defaultHighlightColor` becomes the
 * default colour for the targets it used to cover — the tag colour spreading
 * across every tag type — so the colours stay data keyed by target instead of
 * four separate settings.
 *
 * Runs after the `invert` → `behavior` pass above, so every legacy filter has
 * already been normalised by the time it's folded in. Idempotent: the old keys
 * are removed once merged, and rules already in `option.rules` are kept.
 */
async function migrateRules(): Promise<void> {
  const LEGACY_KEYS = ['option.hideTags', 'option.hideAuthors', 'option.hideWorks', 'option.hideSeries'] as const
  const stored = await browser.storage.local.get([...LEGACY_KEYS, 'option.rules'])
  if (!LEGACY_KEYS.some(key => stored[key] !== undefined))
    return

  const existing = stored['option.rules'] as { enabled?: boolean, filters?: Rule[], colors?: RuleColors } | undefined
  const filters: Rule[] = Array.isArray(existing?.filters) ? [...existing.filters] : []
  const colors: RuleColors = { ...(existing?.colors ?? {}) }
  let enabled = !!existing?.enabled

  /** Record a legacy list's default colour against the targets it used to cover. */
  const setColor = (color: string | undefined, targets: RuleTarget[]) => {
    if (!color)
      return
    for (const target of targets) {
      // Skip a colour that already equals the built-in — nothing to remember.
      if (color !== DEFAULT_RULE_COLORS[target])
        colors[target] = color
    }
  }

  const tags = stored['option.hideTags'] as LegacyList<LegacyTagFilter> | undefined
  if (tags) {
    enabled ||= !!tags.enabled
    setColor(tags.defaultHighlightColor, RULE_TARGETS.filter(isTagTarget))
    for (const f of tags.filters ?? []) {
      if (typeof f?.name !== 'string')
        continue
      filters.push(clean({ target: f.type ?? 'tag', value: f.name, matcher: f.matcher ?? 'exact', behavior: f.behavior, color: f.color }))
    }
  }

  const authors = stored['option.hideAuthors'] as LegacyList<LegacyAuthorFilter> | undefined
  if (authors) {
    enabled ||= !!authors.enabled
    setColor(authors.defaultHighlightColor, ['author'])
    for (const f of authors.filters ?? []) {
      if (typeof f?.userId !== 'string')
        continue
      filters.push(clean({ target: 'author', value: f.userId, pseud: f.pseud, matcher: 'exact', behavior: f.behavior, color: f.color }))
    }
  }

  for (const [key, target] of [['option.hideWorks', 'work'], ['option.hideSeries', 'series']] as const) {
    const list = stored[key] as LegacyList<LegacyEntityFilter> | undefined
    if (!list)
      continue
    enabled ||= !!list.enabled
    setColor(list.defaultHighlightColor, [target])
    for (const f of list.filters ?? []) {
      if (typeof f?.value !== 'string')
        continue
      filters.push(clean({ target, value: f.value, matcher: f.matcher ?? 'exact', behavior: f.behavior, color: f.color }))
    }
  }

  await browser.storage.local.set({ 'option.rules': { enabled, filters, colors } })
  await browser.storage.local.remove([...LEGACY_KEYS])
}

/** Drop the undefined fields so migrated rules match hand-written ones byte for byte. */
function clean(rule: Rule): Rule {
  return Object.fromEntries(Object.entries(rule).filter(([, v]) => v !== undefined)) as unknown as Rule
}

/**
 * `workMarks` went from two hard-coded id sets (`read`, `favorite`) plus a
 * `hideRead` switch to a table of marks, each declaring its own icon, colour,
 * whether it hides results, and which mark it behaves as.
 *
 * A favourite was always a work you'd read, and plain `read` is what you mark a
 * work you have no finer opinion about, so the favourites come out of `read`
 * rather than sitting in both.
 *
 * Runs at most once per install, and `version` is how it knows: a table
 * carrying {@link MARKS_VERSION} is the reader's — they can add marks, rename
 * them, repaint them and switch them off — so nothing here may touch it again.
 * The last pass a pre-version table gets is the one below: the shipped marks it
 * predates merged in, its icon keys rewritten as icon file names, and the stamp
 * that closes the door.
 */
async function migrateWorkMarks(): Promise<void> {
  const key = 'option.workMarks'
  const stored = (await browser.storage.local.get(key))[key] as Record<string, any> | undefined
  if (!stored || typeof stored !== 'object')
    return
  // Any version at all means the table has already been handed over. A later
  // revision adds its own branch here rather than letting a stamped table fall
  // through to the merge below, which is only ever right for one that predates
  // the field.
  if (typeof stored.version === 'number')
    return

  if (stored.marks && typeof stored.marks === 'object') {
    // A table from before the list was editable. Fill in the marks that didn't
    // exist when it was written — a stored mark wins whole, which keeps the
    // order the reader chose (it rides along in each mark's `order`), and
    // normalizing after the merge settles the slots a newly shipped mark lands
    // on top of. This is the last time any of that happens.
    const marks = normalizeMarkOrder(withIconNames({ ...createDefaultMarks(), ...stored.marks }))
    await browser.storage.local.set({ [key]: { ...stored, marks, version: MARKS_VERSION } })
    return
  }

  const marks = createDefaultMarks()
  const favorites = unpackIds(typeof stored.favorite === 'string' ? stored.favorite : '')
  const read = [...unpackIds(typeof stored.read === 'string' ? stored.read : '')].filter(id => !favorites.has(id))
  marks.read!.items = packIds(read)
  marks.read!.hideSearchResult = !!stored.hideRead
  marks.favorite!.items = packIds(favorites)

  await browser.storage.local.set({ [key]: { enabled: !!stored.enabled, marks, version: MARKS_VERSION } })
}

/**
 * Mark-hiding grew a `hideMode` of its own. Before it had one, a hiding mark
 * collapsed or hid according to `hideShowReason` — the switch that still covers
 * the crossover filter — so a reader who turned that off asked
 * for marked works to be gone outright, and the new default (collapse) would
 * quietly put them back on the page.
 *
 * Only ever writes when the old switch disagrees with that default and the
 * table has no answer of its own: a fresh install has neither key stored, and a
 * reader who has since picked a mode owns it. Nothing carries across for
 * `hidePriority`, which has no older setting to inherit from — the point of it
 * is that mark-hiding now outranks the rules by default.
 */
async function migrateMarkHideMode(): Promise<void> {
  const key = 'option.workMarks'
  const showReason = 'option.hideShowReason'
  const stored = await browser.storage.local.get([key, showReason])
  const marks = stored[key] as Record<string, any> | undefined
  if (!marks || typeof marks !== 'object' || marks.hideMode !== undefined)
    return
  if (stored[showReason] !== false)
    return
  await browser.storage.local.set({ [key]: { ...marks, hideMode: 'hide' } })
}

/**
 * Languages are filtered by AO3's own Language dropdown alone, so the setting
 * that hid works in other languages after they loaded goes, its one language
 * (when it had exactly one) becoming the default language filter. See
 * `planLanguageHideRetirement`. Runs after the 0.5.0 reshaping above, which
 * still turns the oldest stored form into the one read here.
 */
async function retireLanguageHiding(): Promise<void> {
  const stored = await browser.storage.local.get(['option.hideLanguages', 'option.searchLanguage'])
  const plan = planLanguageHideRetirement({
    hideLanguages: stored['option.hideLanguages'],
    searchLanguage: stored['option.searchLanguage'],
  })
  if (!plan)
    return
  if (plan.searchLanguage)
    await browser.storage.local.set({ 'option.searchLanguage': plan.searchLanguage })
  await browser.storage.local.remove('option.hideLanguages')
}

/**
 * Tag consolidation became tag sets, where each set has an action: every stored
 * set becomes a Consolidate set. See `planTagSetMigration`.
 */
async function migrateTagSets(): Promise<void> {
  const stored = await browser.storage.local.get(['option.tagConsolidation', 'option.tagSets'])
  const plan = planTagSetMigration({
    tagConsolidation: stored['option.tagConsolidation'],
    tagSets: stored['option.tagSets'],
  })
  if (!plan)
    return
  if (plan.tagSets)
    await browser.storage.local.set({ 'option.tagSets': plan.tagSets })
  await browser.storage.local.remove('option.tagConsolidation')
}

/**
 * Rewrite each mark's `icon` as an icon file name. It used to be a key into a
 * per-context registry that happened to be spelled like the mark's own id
 * (`favorite` → a heart); now it names the icon itself (`mdi/heart`), which is
 * what lets the options page offer a palette that isn't one-icon-per-mark.
 *
 * The resolver translates the old spellings anyway — a table can reach a device
 * from a build that never ran this — so converting on disk is about the stored
 * value matching what the palette shows as selected, not about the icon drawing
 * at all. Which is also why it goes through `legacyMarkIcon` and not the
 * resolver: a value neither map knows is left exactly as it is rather than
 * written down as the fallback bookmark.
 */
function withIconNames(marks: Record<string, any>): Record<string, any> {
  return Object.fromEntries(Object.entries(marks).map(([id, config]) => {
    const icon = legacyMarkIcon(config?.icon)
    return [id, icon === undefined ? config : { ...config, icon }]
  }))
}

/** Blurbs written per `set` while migrating. Two keys each. */
const MIGRATION_CHUNK = 200

/**
 * Stored lists used to carry every work's blurb inline, all in one value
 * (`cache.searchSnapshots`). They now hold short work ids (`cache.searchLists`),
 * and each blurb is stored once, under its work — see `blurbRecord.ts` in
 * common for the layout and why.
 *
 * This runs where there is no DOM (Chrome's background is a service worker), so
 * it only moves markup: each blurb goes across as a string, split from the
 * readings block that belongs to its list rather than to the work, and marked
 * unparsed. The first page that reads it parses it, and writes it back.
 *
 * Runs on every update and after every import, so it has to be idempotent and
 * safe beside new code already writing the new layout:
 * - a list already in the new layout is never overwritten, nor its blurbs;
 * - a blurb already stored is only replaced by a copy scraped later than it;
 * - the lists are re-read immediately before they are written;
 * - the old value is removed last, and only when every entry in it was
 *   understood — a version this build doesn't know stays put for a build that
 *   does. Stopping anywhere before that leaves the next run to finish the job.
 */
async function migrateSearchSnapshots(): Promise<void> {
  const legacy = (await browser.storage.local.get(LEGACY_SNAPSHOTS_KEY))[LEGACY_SNAPSHOTS_KEY]
  if (legacy === undefined)
    return

  const listsKey = 'cache.searchLists'
  const readLists = async (): Promise<{ [key: string]: StoredList }> => {
    const value = (await browser.storage.local.get(listsKey))[listsKey]
    return value && typeof value === 'object' ? value as { [key: string]: StoredList } : {}
  }

  const plan = planLegacyMigration(legacy, await readLists())

  const ids = [...plan.blurbs.keys()]
  const existing = ids.length ? await browser.storage.local.get(ids.map(blurbDataKey)) : {}
  const writes: [string, { html: string, seenAt: number }][] = []
  for (const [id, blurb] of plan.blurbs) {
    const stored = existing[blurbDataKey(id)] as BlurbMeta | undefined
    if (!stored || stored.seenAt < blurb.seenAt)
      writes.push([id, blurb])
  }
  for (let start = 0; start < writes.length; start += MIGRATION_CHUNK) {
    const items: Record<string, unknown> = {}
    for (const [id, { html, seenAt }] of writes.slice(start, start + MIGRATION_CHUNK)) {
      items[blurbKey(id)] = { html }
      items[blurbDataKey(id)] = migratedBlurbMeta(html, seenAt)
    }
    await browser.storage.local.set(items)
  }
  if (writes.length) {
    const packed = (await browser.storage.local.get(BLURB_INDEX_KEY))[BLURB_INDEX_KEY]
    const index = unpackIds(typeof packed === 'string' ? packed : '')
    for (const [id] of writes)
      index.add(id)
    await browser.storage.local.set({ [BLURB_INDEX_KEY]: packIds(index) })
  }

  const lists = await readLists()
  let added = false
  for (const [key, list] of Object.entries(plan.lists)) {
    if (key in lists)
      continue
    lists[key] = list
    added = true
  }
  if (added)
    await browser.storage.local.set({ [listsKey]: lists })

  if (!plan.skipped.length)
    await browser.storage.local.remove(LEGACY_SNAPSHOTS_KEY)
}
