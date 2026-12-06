import type { AuthorRef, BlurbFields, HideMode, Options, SeriesRef, TagRef } from '#common'

import { authorText } from '../../common/blurbFields.ts'
import { entityIdFromURL } from '../../common/data.ts'
import { OPTION_DEFAULTS } from '../../common/optionDefaults.ts'

/**
 * The blurb display test: one work's blurb drawn on the options page as a
 * listing would draw it, with the reader's rules, tag sets and other settings
 * each switched on or off, so what each does to the work can be told apart.
 */

/** Which of the reader's options the test blurb is drawn with. */
export interface BlurbTestLayers {
  rules: boolean
  tagSets: boolean
  /** Every other setting that changes how a blurb is drawn, as one. */
  settings: boolean
}

export const ALL_LAYERS: Readonly<BlurbTestLayers> = { rules: true, tagSets: true, settings: true }

/**
 * The options to draw the test blurb with: the reader's own, less the layers
 * switched off. Rules and tag sets are switched off and kept, so what they hold
 * is still there to see. With the other settings off, each one that changes a
 * blurb is off, or as a fresh install has it where it only shapes what the
 * rules draw.
 */
export function testOptions(options: Options, layers: BlurbTestLayers): Options {
  const settings: Options = layers.settings
    ? options
    : {
        ...options,
        showKudosHitsRatio: false,
        showTotalTime: false,
        showTotalFinish: false,
        hideCrossovers: { ...options.hideCrossovers, enabled: false },
        workMarks: { ...options.workMarks, enabled: false },
        showOriginalTags: false,
        hideShowReason: OPTION_DEFAULTS.hideShowReason,
        hideShowMatchedValues: OPTION_DEFAULTS.hideShowMatchedValues,
      }
  return {
    ...settings,
    rules: layers.rules ? options.rules : { ...options.rules, enabled: false },
    tagSets: layers.tagSets ? options.tagSets : { ...options.tagSets, enabled: false },
  }
}

/** AO3's own hosts, with or without `www.`. */
const ARCHIVE_HOST = /^(?:www\.)?(?:archiveofourown\.(?:org|com|net)|ao3\.org)$/i

/** The work a typed work id or AO3 address names, or null for anything else. */
export function parseWorkRef(text: string): string | null {
  const typed = text.trim()
  if (/^\d+$/.test(typed))
    return typed
  if (!typed || /\s/.test(typed))
    return null
  let url: URL
  try {
    url = new URL(/^[a-z][a-z\d+.-]*:/i.test(typed) ? typed : `https://${typed}`)
  }
  catch {
    return null
  }
  if (!ARCHIVE_HOST.test(url.hostname))
    return null
  return entityIdFromURL(url.href, 'works') ?? null
}

/** How a work the test loads came to it. */
export type LoadSource = 'cache' | 'archive'

/** Why the test couldn't load a work from AO3. */
export type LoadFailure = 'gone' | 'refused' | 'blocked' | 'unreachable'

/** Why a fetch of one work's page built no blurb, or null when it built one. */
export function loadFailure(result: { built: boolean, failed: readonly string[], gone: readonly string[], blocked: boolean }): LoadFailure | null {
  if (result.built)
    return null
  if (result.gone.length)
    return 'gone'
  if (result.failed.length)
    return 'refused'
  return result.blocked ? 'blocked' : 'unreachable'
}

export const NOT_A_WORK = 'Enter a work\'s id, or its address on AO3.'

export const LOADED_FROM: Readonly<Record<LoadSource, string>> = {
  cache: 'Loaded from the blurbs this browser keeps.',
  archive: 'Loaded from AO3.',
}

export const LOAD_FAILURES: Readonly<Record<LoadFailure, string>> = {
  gone: 'AO3 has no work with that id.',
  refused: 'AO3 wouldn\'t show that work. It may be for logged-in users only.',
  blocked: 'AO3 asked for a pause. Try again in a minute.',
  unreachable: 'AO3 didn\'t answer.',
}

/** What the reader's options do to the test work, as the test shows it. */
export const VERDICTS: Readonly<Record<HideMode | 'shown', string>> = {
  shown: 'Shown',
  collapse: 'Collapsed',
  hide: 'Hidden: drawn collapsed here, left out of listings',
}

/** A stored test blurb's shape: one of another is dropped. */
export const BLURB_TEST_VERSION = 1

function isTagList(value: unknown): value is TagRef[] {
  return Array.isArray(value) && value.every(tag => typeof tag?.name === 'string')
}

/** The test blurb a stored record holds, or null for none, or one this build can't read. */
export function readBlurbTest(raw: unknown): BlurbFields | null {
  const record = raw as { v?: unknown, fields?: Partial<Record<keyof BlurbFields, unknown>> } | null
  const f = record?.fields
  if (record?.v !== BLURB_TEST_VERSION || !f || typeof f !== 'object')
    return null
  const readable = typeof f.workId === 'string'
    && typeof f.title === 'string'
    && typeof f.summaryHtml === 'string'
    && Array.isArray(f.authors) && f.authors.every(author => typeof author?.userId === 'string')
    && Array.isArray(f.series) && f.series.every(series => typeof series?.id === 'string' && typeof series.name === 'string')
    && Array.isArray(f.categories) && f.categories.every(name => typeof name === 'string')
    && [f.fandoms, f.warnings, f.relationships, f.characters, f.freeforms].every(isTagList)
    && (f.rating === null || typeof f.rating === 'string')
    && (f.language === null || typeof f.language === 'string')
    && !!f.stats && typeof f.stats === 'object'
    && (f.date === null || typeof f.date === 'object')
  return readable ? f as BlurbFields : null
}

/** The test blurb as the edit view holds it: lists one entry a line, numbers as typed. */
export interface BlurbDraft {
  workId: string
  title: string
  anonymous: boolean
  /** A user name, or `Pseud (user)`, a line. */
  authors: string
  /** `Name (id)`, a line. */
  series: string
  fandoms: string
  rating: string
  warnings: string[]
  categories: string[]
  relationships: string
  characters: string
  freeforms: string
  words: string
  /** Chapters posted. */
  chapters: string
  /** Chapters planned; blank for AO3's `?`. */
  total: string
  kudos: string
  hits: string
}

const lines = (text: string): string[] => text.split('\n').map(line => line.trim()).filter(Boolean)
const digits = (text: string | undefined): string => (text ?? '').replace(/\D/g, '')

function authorLine(author: AuthorRef): string {
  return authorText({ userId: author.userId, pseud: author.pseud })
}

function seriesLine(series: SeriesRef): string {
  return `${series.name} (${series.id})`
}

/** The edit view's draft of `fields`. */
export function draftFromFields(fields: BlurbFields): BlurbDraft {
  const [chapters, total] = (fields.stats.chapters ?? '').split('/')
  return {
    workId: fields.workId,
    title: fields.title,
    anonymous: fields.authors.length === 0,
    authors: fields.authors.map(authorLine).join('\n'),
    series: fields.series.map(seriesLine).join('\n'),
    fandoms: fields.fandoms.map(tag => tag.name).join('\n'),
    rating: fields.rating ?? '',
    warnings: fields.warnings.map(tag => tag.name),
    categories: [...fields.categories],
    relationships: fields.relationships.map(tag => tag.name).join('\n'),
    characters: fields.characters.map(tag => tag.name).join('\n'),
    freeforms: fields.freeforms.map(tag => tag.name).join('\n'),
    words: digits(fields.stats.words),
    chapters: digits(chapters),
    total: digits(total),
    kudos: digits(fields.stats.kudos),
    hits: digits(fields.stats.hits),
  }
}

/** A user name, or `Pseud (user)`, as the author it names; null for neither. */
function parseAuthor(line: string): { userId: string, pseud: string } | null {
  const both = line.match(/^(.*\S)\s*\(([^()\s]+)\)$/)
  if (both)
    return { userId: both[2]!, pseud: both[1]! }
  return /^[^\s()]+$/.test(line) ? { userId: line, pseud: line } : null
}

/** `Name (id)` as the series it names; null when it ends in no id. */
function parseSeries(line: string): { id: string, name: string } | null {
  const match = line.match(/^(.*\S)\s*\((\d+)\)$/)
  return match ? { id: match[2]!, name: match[1]! } : null
}

/** The stats the draft writes, each with its label for a problem. */
const NUMBERS = [
  ['words', 'Words', false],
  ['chapters', 'Chapters', true],
  ['total', 'Planned chapters', false],
  ['kudos', 'Kudos', false],
  ['hits', 'Hits', false],
] as const satisfies readonly (readonly [keyof BlurbDraft, string, boolean])[]

export const DRAFT_PROBLEMS = {
  workId: 'The work id is a number, such as 123456.',
  title: 'The work needs a title.',
  noAuthors: 'Add an author, or switch Anonymous on.',
  author: (line: string) => `Can't read the author “${line}”. Write a user name, or a pseud and its user as Pseud (user).`,
  series: (line: string) => `Can't read the series “${line}”. End it with its id in brackets, as Name (123).`,
  number: (label: string) => `${label} is a whole number.`,
} as const

/** What stops the draft being saved, first problem first; empty when nothing does. */
export function draftProblems(draft: BlurbDraft): string[] {
  const problems: string[] = []
  if (!/^\d+$/.test(draft.workId.trim()))
    problems.push(DRAFT_PROBLEMS.workId)
  if (!draft.title.trim())
    problems.push(DRAFT_PROBLEMS.title)
  if (!draft.anonymous) {
    const authors = lines(draft.authors)
    if (!authors.length)
      problems.push(DRAFT_PROBLEMS.noAuthors)
    for (const line of authors) {
      if (!parseAuthor(line))
        problems.push(DRAFT_PROBLEMS.author(line))
    }
  }
  for (const line of lines(draft.series)) {
    if (!parseSeries(line))
      problems.push(DRAFT_PROBLEMS.series(line))
  }
  for (const [key, label, required] of NUMBERS) {
    const value = (draft[key] as string).trim()
    if (value ? !/^\d+$/.test(value) : required)
      problems.push(DRAFT_PROBLEMS.number(label))
  }
  return problems
}

/** Tags by the names typed, each keeping the address it had where its name was there before. */
function tagsNamed(names: string[], before: readonly TagRef[]): TagRef[] {
  return names.map(name => before.find(tag => tag.name === name) ?? { name })
}

/** A count as AO3 writes it, keeping how it was written where the number hasn't changed. */
function statText(typed: string, before: string | undefined): string | undefined {
  const value = typed.trim()
  if (!value)
    return undefined
  return digits(before) === value ? before : Number(value).toLocaleString('en-US')
}

/**
 * The fields a saved draft gives, over the ones it was opened on: what the
 * draft doesn't hold (the summary, the date, comments and bookmarks) is kept,
 * and so is what was known of an author, tag or series still named. Only for a
 * draft {@link draftProblems} finds nothing wrong with.
 */
export function fieldsFromDraft(base: BlurbFields, draft: BlurbDraft): BlurbFields {
  const authors = draft.anonymous
    ? []
    : lines(draft.authors).flatMap((line) => {
        const author = parseAuthor(line)
        if (!author)
          return []
        return [base.authors.find(known => known.userId === author.userId && (known.pseud ?? known.userId) === author.pseud) ?? author]
      })
  const series = lines(draft.series).flatMap((line) => {
    const parsed = parseSeries(line)
    if (!parsed)
      return []
    const known = base.series.find(s => s.id === parsed.id)
    return [known && known.name === parsed.name ? known : { ...parsed, part: known?.part ?? 1 }]
  })

  const stats = { ...base.stats }
  for (const key of ['words', 'kudos', 'hits'] as const) {
    const value = statText(draft[key], base.stats[key])
    if (value === undefined)
      delete stats[key]
    else
      stats[key] = value
  }
  const [writtenBefore, totalBefore] = (base.stats.chapters ?? '').split('/')
  const chaptersKept = digits(writtenBefore) === draft.chapters.trim() && digits(totalBefore) === draft.total.trim()
  stats.chapters = chaptersKept ? base.stats.chapters : `${draft.chapters.trim()}/${draft.total.trim() || '?'}`

  const next: BlurbFields = {
    ...base,
    workId: draft.workId.trim(),
    title: draft.title.trim(),
    authors,
    fandoms: tagsNamed(lines(draft.fandoms), base.fandoms),
    rating: draft.rating || null,
    warnings: tagsNamed(draft.warnings, base.warnings),
    categories: [...draft.categories],
    relationships: tagsNamed(lines(draft.relationships), base.relationships),
    characters: tagsNamed(lines(draft.characters), base.characters),
    freeforms: tagsNamed(lines(draft.freeforms), base.freeforms),
    series,
    stats,
  }
  if (authors.length)
    delete next.byline
  return next
}
