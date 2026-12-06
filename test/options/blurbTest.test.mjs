import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import { OPTION_DEFAULTS } from '../../src/common/optionDefaults.ts'
import {
  ALL_LAYERS,
  BLURB_TEST_VERSION,
  DRAFT_PROBLEMS,
  draftFromFields,
  draftProblems,
  fieldsFromDraft,
  loadFailure,
  parseWorkRef,
  readBlurbTest,
  testOptions,
} from '../../src/options_ui/model/blurbTest.ts'

/** A work as the blurb display test holds it. */
function fields(overrides = {}) {
  return {
    workId: '42',
    title: 'Almost Ever After',
    authors: [
      { userId: 'Alsike', pseud: 'Alsike', text: 'Alsike', href: '/users/Alsike/pseuds/Alsike' },
      { userId: 'Other', pseud: 'Pen', text: 'Pen (Other)', href: '/users/Other/pseuds/Pen' },
    ],
    restricted: false,
    fandoms: [{ name: 'Criminal Minds', href: '/tags/Criminal%20Minds/works' }],
    rating: 'Teen And Up Audiences',
    warnings: [{ name: 'No Archive Warnings Apply', href: '/tags/No%20Archive%20Warnings%20Apply/works' }],
    categories: ['F/F'],
    relationships: [{ name: 'Emma Frost/Emily Prentiss', href: '/tags/Emma*s*Emily/works' }],
    characters: [{ name: 'Emma Frost' }, { name: 'Emily Prentiss' }],
    freeforms: [{ name: 'Fluff' }],
    series: [{ id: '7', name: 'Parties', part: 2 }],
    summaryHtml: '<p>Elizabeth is having a party.</p>',
    language: 'English',
    stats: { words: '3,169', chapters: '2/3', comments: '11', kudos: '86', bookmarks: '8', hits: '1,101' },
    date: { epoch: 1340064000, display: '19 Jun 2012' },
    ...overrides,
  }
}

/** The reader's options, with something set in each layer the test switches. */
function readerOptions() {
  return {
    ...OPTION_DEFAULTS,
    rules: { ...OPTION_DEFAULTS.rules, enabled: true, filters: [{ target: 'tag', matcher: 'exact', value: 'Fluff', behavior: 'hide' }] },
    tagSets: { enabled: true, sets: [{ action: 'consolidate', inputs: ['Fluff'], outputs: [{ name: 'Soft' }] }] },
    showOriginalTags: true,
    hideCrossovers: { enabled: true, maxFandoms: 2 },
    workMarks: { ...OPTION_DEFAULTS.workMarks, enabled: true },
    showKudosHitsRatio: true,
    showTotalTime: true,
    showTotalFinish: true,
    hideShowMatchedValues: false,
  }
}

describe('parseWorkRef', () => {
  test('takes a work id as it is', () => {
    assert.equal(parseWorkRef(' 42 '), '42')
  })

  test('takes a work, chapter or collection address on AO3, with or without its scheme', () => {
    assert.equal(parseWorkRef('https://archiveofourown.org/works/42'), '42')
    assert.equal(parseWorkRef('https://archiveofourown.org/works/42/chapters/9?view_adult=true#main'), '42')
    assert.equal(parseWorkRef('archiveofourown.org/collections/yuletide/works/42'), '42')
    assert.equal(parseWorkRef('https://www.ao3.org/works/42'), '42')
  })

  test('refuses anything else', () => {
    for (const text of ['', 'abc', 'https://archiveofourown.org/series/42', 'https://example.com/works/42', '4 2'])
      assert.equal(parseWorkRef(text), null, text)
  })
})

describe('testOptions', () => {
  test('with every layer on, the reader\'s own options', () => {
    const options = readerOptions()
    assert.deepEqual(testOptions(options, ALL_LAYERS), options)
  })

  test('rules off turns the rules off and keeps them', () => {
    const options = readerOptions()
    const shown = testOptions(options, { ...ALL_LAYERS, rules: false })
    assert.equal(shown.rules.enabled, false)
    assert.deepEqual(shown.rules.filters, options.rules.filters)
    assert.deepEqual(shown.tagSets, options.tagSets)
    assert.equal(shown.showKudosHitsRatio, true)
  })

  test('tag sets off turns the tag sets off and keeps them', () => {
    const options = readerOptions()
    const shown = testOptions(options, { ...ALL_LAYERS, tagSets: false })
    assert.equal(shown.tagSets.enabled, false)
    assert.deepEqual(shown.tagSets.sets, options.tagSets.sets)
    assert.deepEqual(shown.rules, options.rules)
  })

  test('other settings off undoes every other setting that changes a blurb, leaving the rules and tag sets as they are', () => {
    const options = readerOptions()
    const shown = testOptions(options, { ...ALL_LAYERS, settings: false })
    assert.equal(shown.showKudosHitsRatio, false)
    assert.equal(shown.showTotalTime, false)
    assert.equal(shown.showTotalFinish, false)
    assert.equal(shown.hideCrossovers.enabled, false)
    assert.equal(shown.workMarks.enabled, false)
    assert.equal(shown.showOriginalTags, false)
    assert.equal(shown.hideShowMatchedValues, OPTION_DEFAULTS.hideShowMatchedValues)
    assert.deepEqual(shown.rules, options.rules)
    assert.deepEqual(shown.tagSets, options.tagSets)
  })

  test('leaves the reader\'s options untouched', () => {
    const options = readerOptions()
    const before = structuredClone(options)
    testOptions(options, { rules: false, tagSets: false, settings: false })
    assert.deepEqual(options, before)
  })
})

describe('the edit draft', () => {
  test('saved unchanged, gives back the fields it was opened on', () => {
    const work = fields()
    assert.deepEqual(fieldsFromDraft(work, draftFromFields(work)), work)
  })

  test('shows each list one entry a line, authors as AO3 writes them, series with their ids, and numbers bare', () => {
    const draft = draftFromFields(fields())
    assert.equal(draft.authors, 'Alsike\nPen (Other)')
    assert.equal(draft.series, 'Parties (7)')
    assert.equal(draft.characters, 'Emma Frost\nEmily Prentiss')
    assert.deepEqual(draft.warnings, ['No Archive Warnings Apply'])
    assert.equal(draft.words, '3169')
    assert.equal(draft.chapters, '2')
    assert.equal(draft.total, '3')
    assert.equal(draft.hits, '1101')
    assert.equal(draft.anonymous, false)
  })

  test('an open-ended work\'s total is left blank, and saved as AO3\'s "?"', () => {
    const draft = draftFromFields(fields({ stats: { chapters: '5/?' } }))
    assert.equal(draft.total, '')
    assert.equal(fieldsFromDraft(fields(), { ...draft, total: '' }).stats.chapters, '5/?')
  })

  test('saved edited, keeps what it knew about an entry still named and starts afresh for a new one', () => {
    const work = fields()
    const draft = {
      ...draftFromFields(work),
      authors: 'Pen (Other)\nNewcomer',
      fandoms: 'Criminal Minds\nX-Men',
      series: 'Parties (7)\nMore (8)',
      words: '12000',
    }
    const next = fieldsFromDraft(work, draft)
    assert.deepEqual(next.authors, [work.authors[1], { userId: 'Newcomer', pseud: 'Newcomer' }])
    assert.deepEqual(next.fandoms, [work.fandoms[0], { name: 'X-Men' }])
    assert.deepEqual(next.series, [work.series[0], { id: '8', name: 'More', part: 1 }])
    assert.equal(next.stats.words, '12,000')
    assert.equal(next.stats.comments, '11')
  })

  test('anonymous leaves the byline with no author links, whatever authors are typed', () => {
    const next = fieldsFromDraft(fields(), { ...draftFromFields(fields()), anonymous: true })
    assert.deepEqual(next.authors, [])
  })

  test('a stat left blank is left off', () => {
    const next = fieldsFromDraft(fields(), { ...draftFromFields(fields()), kudos: '' })
    assert.equal('kudos' in next.stats, false)
  })

  test('says what it can\'t save', () => {
    const draft = draftFromFields(fields())
    assert.deepEqual(draftProblems(draft), [])
    assert.deepEqual(draftProblems({ ...draft, workId: 'x1' }), [DRAFT_PROBLEMS.workId])
    assert.deepEqual(draftProblems({ ...draft, title: '  ' }), [DRAFT_PROBLEMS.title])
    assert.deepEqual(draftProblems({ ...draft, authors: '' }), [DRAFT_PROBLEMS.noAuthors])
    assert.deepEqual(draftProblems({ ...draft, authors: '', anonymous: true }), [])
    assert.deepEqual(draftProblems({ ...draft, authors: 'Pen (Oth er)' }), [DRAFT_PROBLEMS.author('Pen (Oth er)')])
    assert.deepEqual(draftProblems({ ...draft, series: 'Parties' }), [DRAFT_PROBLEMS.series('Parties')])
    assert.deepEqual(draftProblems({ ...draft, kudos: 'many' }), [DRAFT_PROBLEMS.number('Kudos')])
    assert.deepEqual(draftProblems({ ...draft, chapters: '' }), [DRAFT_PROBLEMS.number('Chapters')])
  })
})

describe('readBlurbTest', () => {
  test('reads a record of this version', () => {
    assert.deepEqual(readBlurbTest({ v: BLURB_TEST_VERSION, fields: fields() }), fields())
  })

  test('drops nothing stored, another version, or fields it can\'t read', () => {
    assert.equal(readBlurbTest(null), null)
    assert.equal(readBlurbTest({ v: BLURB_TEST_VERSION + 1, fields: fields() }), null)
    assert.equal(readBlurbTest({ v: BLURB_TEST_VERSION, fields: { ...fields(), fandoms: 'Criminal Minds' } }), null)
    assert.equal(readBlurbTest({ v: BLURB_TEST_VERSION, fields: { ...fields(), workId: 42 } }), null)
  })
})

describe('loadFailure', () => {
  test('a work built is no failure', () => {
    assert.equal(loadFailure({ built: true, failed: [], gone: [], blocked: false }), null)
  })

  test('says why nothing was built', () => {
    assert.equal(loadFailure({ built: false, failed: ['42'], gone: ['42'], blocked: false }), 'gone')
    assert.equal(loadFailure({ built: false, failed: ['42'], gone: [], blocked: false }), 'refused')
    assert.equal(loadFailure({ built: false, failed: [], gone: [], blocked: true }), 'blocked')
    assert.equal(loadFailure({ built: false, failed: [], gone: [], blocked: false }), 'unreachable')
  })
})
