import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import { OPTION_DEFAULTS } from '../../src/common/optionDefaults.ts'
import { buildLocalUpdate, canonicalStringify, pruneToSynced, syncedKeys } from '../../src/common/syncCodec.ts'
import { mergeSynced } from '../../src/common/syncMerge.ts'
import { markedWorks, marksFixture, range, rulesFixture, textReplacementsFixture, trackedListsFixture } from './harness.mjs'

const withOptions = (update = {}) => ({ ...structuredClone(OPTION_DEFAULTS), ...structuredClone(update) })
const rule = (value, over = {}) => ({ target: 'freeform', value, matcher: 'exact', behavior: 'hide', ...over })
const values = options => options.rules.filters.map(filter => filter.value)

/** The copy another browser holding `theirs` uploads, as a pull lays it over `local`. */
const incoming = (theirs, local, writerKeys = syncedKeys(OPTION_DEFAULTS)) =>
  buildLocalUpdate(pruneToSynced(theirs, OPTION_DEFAULTS), OPTION_DEFAULTS, local, writerKeys)

/**
 * `local`'s unsent edits since both browsers held `agreed`, merged with the
 * copy a browser holding `theirs` uploaded.
 */
function merge(agreed, local, theirs, writerKeys) {
  const args = { base: pruneToSynced(agreed, OPTION_DEFAULTS), local, remote: incoming(theirs, local, writerKeys), defaults: OPTION_DEFAULTS }
  const before = structuredClone(args)
  const merged = mergeSynced(args)
  assert.deepEqual(args, before, 'what the merge was given is left as it was')
  return merged
}

const MAIN = { rules: rulesFixture(6), workMarks: marksFixture(range(100, 10)), textReplacements: textReplacementsFixture(4), trackedLists: trackedListsFixture(3), wordsPerMinute: 320 }

describe('mergeSynced', () => {
  test('a browser with nothing unsent takes the incoming copy as it is', () => {
    const agreed = withOptions(MAIN)
    const theirs = withOptions({ ...MAIN, rules: rulesFixture(9), wordsPerMinute: 200, darkSkin: true, workMarks: marksFixture(range(100, 14)) })
    assert.deepEqual(merge(agreed, agreed, theirs), incoming(theirs, agreed))
  })

  test('a copy that changed nothing leaves this browser as it is', () => {
    const agreed = withOptions(MAIN)
    const local = withOptions({ ...MAIN, rules: rulesFixture(3), wordsPerMinute: 200, darkSkin: true, workMarks: marksFixture(range(100, 14)) })
    assert.deepEqual(merge(agreed, local, agreed), local)
  })

  test('different settings changed on each side are both kept', () => {
    const agreed = withOptions(MAIN)
    const merged = merge(agreed, { ...agreed, wordsPerMinute: 400 }, { ...agreed, darkSkin: true, hideCrossovers: { enabled: false, maxFandoms: 3 } })
    assert.equal(merged.wordsPerMinute, 400)
    assert.equal(merged.darkSkin, true)
    assert.deepEqual(merged.hideCrossovers, { enabled: false, maxFandoms: 3 })
  })

  test('the same setting changed on both sides is as this browser set it', () => {
    const agreed = withOptions(MAIN)
    assert.equal(merge(agreed, { ...agreed, wordsPerMinute: 400 }, { ...agreed, wordsPerMinute: 150 }).wordsPerMinute, 400)
  })

  describe('a setting at its default on one side', () => {
    const agreed = withOptions(MAIN)

    test('put back to its default here, it stays there', () => {
      assert.equal(merge(agreed, { ...agreed, wordsPerMinute: 200 }, { ...agreed, darkSkin: true }).wordsPerMinute, 200)
    })

    test('put back to its default there, it goes there', () => {
      assert.equal(merge(agreed, { ...agreed, darkSkin: true }, { ...agreed, wordsPerMinute: 200 }).wordsPerMinute, 200)
    })

    test('moved off its default there, it follows', () => {
      const merged = merge(agreed, { ...agreed, wordsPerMinute: 400 }, { ...agreed, darkSkin: true })
      assert.equal(merged.darkSkin, true)
    })

    test('moved off its default here, it stays moved', () => {
      assert.equal(merge(agreed, { ...agreed, darkSkin: true }, { ...agreed, wordsPerMinute: 150 }).darkSkin, true)
    })
  })

  describe('rules', () => {
    const agreed = withOptions({ rules: { ...rulesFixture(0), filters: [rule('A'), rule('B'), rule('C')] } })
    const withRules = (filters, over = {}) => ({ ...agreed, rules: { ...agreed.rules, ...over, filters } })

    test('a rule added on each side: both are kept', () => {
      const merged = merge(agreed, withRules([rule('A'), rule('B'), rule('C'), rule('Mine')]), withRules([rule('A'), rule('B'), rule('C'), rule('Theirs')]))
      assert.deepEqual(values(merged), ['A', 'B', 'C', 'Theirs', 'Mine'])
    })

    test('a rule removed here does not come back because the other browser still had it', () => {
      const merged = merge(agreed, withRules([rule('B'), rule('C')]), withRules([rule('A'), rule('B'), rule('C'), rule('Theirs')]))
      assert.deepEqual(values(merged), ['B', 'C', 'Theirs'])
    })

    test('a rule removed there, untouched here, is removed', () => {
      const merged = merge(agreed, withRules([rule('A'), rule('B'), rule('C'), rule('Mine')]), withRules([rule('A'), rule('C')]))
      assert.deepEqual(values(merged), ['A', 'C', 'Mine'])
    })

    test('a rule edited here and another edited there: both edits are kept', () => {
      const merged = merge(agreed, withRules([rule('A', { behavior: 'highlight' }), rule('B'), rule('C')]), withRules([rule('A'), rule('B'), rule('C', { priority: 7 })]))
      assert.deepEqual(merged.rules.filters, [rule('A', { behavior: 'highlight' }), rule('B'), rule('C', { priority: 7 })])
    })

    test('the same rule edited on both sides is as this browser left it', () => {
      const merged = merge(agreed, withRules([rule('A', { behavior: 'highlight' }), rule('B'), rule('C')]), withRules([rule('A', { behavior: 'collapse' }), rule('B'), rule('C')]))
      assert.equal(merged.rules.filters[0].behavior, 'highlight')
    })

    test('the option\'s other fields merge one by one', () => {
      const merged = merge(agreed, withRules(agreed.rules.filters, { enabled: false }), withRules([rule('A')], { colors: { freeform: '#123456' }, alwaysShowPriority: 6 }))
      assert.equal(merged.rules.enabled, false)
      assert.deepEqual(merged.rules.colors, { freeform: '#123456' })
      assert.equal(merged.rules.alwaysShowPriority, 6)
      assert.deepEqual(values(merged), ['A'])
    })

    test('a list holding the same rule twice still merges rule by rule', () => {
      const twice = [rule('A'), rule('A', { behavior: 'highlight' }), rule('Mine')]
      assert.deepEqual(merge(agreed, withRules(twice), withRules([rule('A'), rule('Theirs')])).rules.filters, [rule('A'), rule('Theirs'), rule('A', { behavior: 'highlight' }), rule('Mine')])
      assert.deepEqual(values(merge(agreed, agreed, withRules([rule('A'), rule('A'), rule('Theirs')]))), ['A', 'A', 'Theirs'])
    })

    test('two rules for one tag name, told apart by what they match: a rule added on each side', () => {
      const both = withRules([rule('Angst'), rule('Angst', { target: 'character' })])
      const merged = merge(both, withRules([...both.rules.filters, rule('Mine')]), withRules([...both.rules.filters, rule('Theirs')]))
      assert.deepEqual(merged.rules.filters, [...both.rules.filters, rule('Theirs'), rule('Mine')])
    })

    test('a colour set on each side, for different kinds of rule: both are kept', () => {
      const merged = merge(agreed, { ...agreed, rules: { ...agreed.rules, colors: { ...agreed.rules.colors, freeform: '#111111' } } }, { ...agreed, rules: { ...agreed.rules, colors: { ...agreed.rules.colors, character: '#222222' } } })
      assert.deepEqual(merged.rules.colors, { ...agreed.rules.colors, freeform: '#111111', character: '#222222' })
    })
  })

  describe('text replacements', () => {
    const agreed = withOptions({ textReplacements: textReplacementsFixture(3) })
    const [first, second, third] = agreed.textReplacements.rules
    const withReplacements = (rules, over = {}) => ({ ...agreed, textReplacements: { ...agreed.textReplacements, ...over, rules } })
    const extra = find => ({ find, replace: 'x', caseSensitive: false, matchCasing: false, wholeWord: true })

    test('one added on each side, one edited, one removed', () => {
      const local = withReplacements([first, { ...second, replace: 'mine' }, third, extra('mine')])
      const theirs = withReplacements([first, second, extra('theirs')], { tools: false })
      const merged = merge(agreed, local, theirs)
      assert.deepEqual(merged.textReplacements.rules, [first, { ...second, replace: 'mine' }, extra('theirs'), extra('mine')])
      assert.equal(merged.textReplacements.tools, false)
      assert.equal(merged.textReplacements.enabled, true)
    })

    test('an order changed here stands while the other side only edits', () => {
      const merged = merge(agreed, withReplacements([third, first, second]), withReplacements([first, { ...second, replace: 'theirs' }, third]))
      assert.deepEqual(merged.textReplacements.rules, [third, first, { ...second, replace: 'theirs' }])
    })

    test('two that find the same text don\'t keep the other side\'s new one out', () => {
      const pair = [first, { ...first, replace: 'again' }]
      assert.deepEqual(merge(agreed, withReplacements([...pair, second, third]), withReplacements([first, second, third, extra('theirs')])).textReplacements.rules, [first, second, third, extra('theirs'), { ...first, replace: 'again' }])
      assert.deepEqual(merge(agreed, withReplacements([first, second, third, extra('mine')]), withReplacements([...pair, second, third])).textReplacements.rules, [...pair, second, third, extra('mine')])
    })
  })

  describe('tracked lists', () => {
    const agreed = withOptions({ trackedLists: trackedListsFixture(3) })
    const [l0, l1, l2] = agreed.trackedLists.lists
    const withLists = (lists, over = {}) => ({ ...agreed, trackedLists: { ...agreed.trackedLists, ...over, lists } })
    const added = id => ({ ...l0, id, url: `/works/search?work_search%5Bquery%5D=${id}`, alias: id })

    test('a list refined here and one retitled there: both stand, and each side\'s new list is kept', () => {
      const refined = { ...l1, url: '/works/search?work_search%5Bquery%5D=refined' }
      const retitled = { ...l2, alias: 'Renamed' }
      const merged = merge(agreed, withLists([l0, refined, l2, added('mine')], { reviewedThrough: 20100 }), withLists([l0, l1, retitled, added('theirs')], { target: 60 }))
      assert.deepEqual(merged.trackedLists.lists, [l0, refined, retitled, added('theirs'), added('mine')])
      assert.equal(merged.trackedLists.reviewedThrough, 20100)
      assert.equal(merged.trackedLists.target, 60)
    })

    test('a list this browser stopped tracking stays gone', () => {
      assert.deepEqual(merge(agreed, withLists([l0, l2]), withLists([l0, { ...l1, alias: 'Renamed' }, l2, added('theirs')])).trackedLists.lists, [l0, l2, added('theirs')])
    })

    test('the same search tracked on each side is one list, the incoming one', () => {
      const theirs = { ...added('theirs'), url: '/works/search?work_search%5Bquery%5D=shared' }
      const mine = { ...added('mine'), url: '/works/search?work_search%5Bquery%5D=shared', alias: 'Mine' }
      assert.deepEqual(merge(agreed, withLists([l0, l1, l2, mine, added('other')]), withLists([l0, l1, l2, theirs])).trackedLists.lists, [l0, l1, l2, theirs, added('other')])
    })

    test('a list refined here into the search of one added there is still this browser\'s list', () => {
      const theirs = { ...added('theirs'), url: '/works/search?work_search%5Bquery%5D=shared' }
      const refined = { ...l1, url: '/works/search?work_search%5Bquery%5D=shared' }
      assert.deepEqual(merge(agreed, withLists([l0, refined, l2]), withLists([l0, l1, l2, theirs])).trackedLists.lists, [l0, refined, l2, theirs])
    })

    test('entries with no id, given one on each side, are one list each', () => {
      const { id: one, ...bare0 } = l0
      const { id: two, ...bare1 } = l1
      const legacy = withLists([bare0, bare1])
      const merged = merge(legacy, withLists([{ ...bare0, id: 'mine0' }, { ...bare1, id: 'mine1' }]), withLists([{ ...bare0, id: 'theirs0' }, { ...bare1, id: 'theirs1' }]))
      assert.deepEqual(merged.trackedLists.lists.map(list => list.id), ['theirs0', 'theirs1'])
    })
  })

  test('works marked on each side all stay marked', () => {
    const agreed = withOptions({ workMarks: marksFixture(range(100, 10)) })
    const merged = merge(agreed, { ...agreed, workMarks: marksFixture([...range(100, 10), '500']) }, { ...agreed, workMarks: marksFixture([...range(101, 9), '600']) })
    assert.deepEqual([...markedWorks(merged)].sort(), [...range(101, 9), '500', '600'].sort())
  })

  describe('tag sets, which nothing names', () => {
    const set = name => ({ action: 'consolidate', inputs: [`${name} in`], outputs: [{ name: `${name} out` }] })
    const withSets = (sets, over = {}) => withOptions({ tagSets: { enabled: true, ...over, sets } })
    const agreed = withSets([set('a'), set('b')])

    test('a set added on each side: both are kept', () => {
      const merged = merge(agreed, withSets([set('a'), set('b'), set('mine')]), withSets([set('a'), set('b'), set('theirs')], { enabled: false }))
      assert.deepEqual(merged.tagSets, { enabled: false, sets: [set('a'), set('b'), set('theirs'), set('mine')] })
    })

    test('a set taken out here stays out, and one taken out there goes', () => {
      assert.deepEqual(merge(agreed, withSets([set('b'), set('mine')]), withSets([set('a'), set('theirs')])).tagSets.sets, [set('theirs'), set('mine')])
    })

    test('a set edited here is this browser\'s, beside what the other side added', () => {
      const edited = { ...set('a'), inputs: ['a in', 'more'] }
      assert.deepEqual(merge(agreed, withSets([edited, set('b')]), withSets([set('a'), set('b'), set('theirs')])).tagSets.sets, [set('b'), set('theirs'), edited])
    })

    test('with nothing changed here, the sets are the incoming ones', () => {
      const theirs = withSets([set('theirs'), set('a')])
      assert.deepEqual(merge(agreed, { ...agreed, darkSkin: true }, theirs).tagSets, theirs.tagSets)
    })
  })

  test('word count ranges added on each side are all kept', () => {
    const agreed = withOptions()
    const ranges = agreed.wordCountToolbar.ranges
    const withRanges = list => ({ ...agreed, wordCountToolbar: { ...agreed.wordCountToolbar, ranges: list } })
    const merged = merge(agreed, withRanges([...ranges, { from: 1, to: 2 }]), withRanges([...ranges.slice(1), { from: 3, to: 4 }]))
    assert.deepEqual(merged.wordCountToolbar.ranges, [...ranges.slice(1), { from: 3, to: 4 }, { from: 1, to: 2 }])
  })

  test('a setting with fields merges field by field', () => {
    const agreed = withOptions({ hideCrossovers: { enabled: true, maxFandoms: 3 } })
    const merged = merge(agreed, { ...agreed, hideCrossovers: { enabled: false, maxFandoms: 3 } }, { ...agreed, hideCrossovers: { enabled: true, maxFandoms: 7 } })
    assert.deepEqual(merged.hideCrossovers, { enabled: false, maxFandoms: 7 })
  })

  test('what never syncs stays this browser\'s', () => {
    const agreed = withOptions(MAIN)
    const local = { ...agreed, user: { userId: 'reader' }, verbose: true, savedLists: { lists: { s1: { title: 'Kept here' } } }, theme: { chosen: 'inherit', current: 'dark' }, wordsPerMinute: 400 }
    const theirs = { ...agreed, user: { userId: 'someone-else' }, verbose: false, theme: { chosen: 'dark', current: 'light' } }
    const merged = merge(agreed, local, theirs)
    assert.deepEqual(merged.user, local.user)
    assert.equal(merged.verbose, true)
    assert.deepEqual(merged.savedLists, local.savedLists)
    assert.deepEqual(merged.theme, { chosen: 'dark', current: 'dark' })
  })

  test('a theme chosen there replaces one this browser left as agreed', () => {
    const agreed = withOptions({ ...MAIN, theme: { chosen: 'dark', current: 'dark' } })
    assert.equal(merge(agreed, { ...agreed, wordsPerMinute: 400 }, { ...agreed, theme: { chosen: 'light', current: 'light' } }).theme.chosen, 'light')
  })

  test('the theme chosen here stands over the one chosen there', () => {
    const agreed = withOptions(MAIN)
    const merged = merge(agreed, { ...agreed, theme: { chosen: 'light', current: 'light' } }, { ...agreed, theme: { chosen: 'dark', current: 'dark' } })
    assert.deepEqual(merged.theme, { chosen: 'light', current: 'light' })
  })

  test('a setting the writer of the copy never knew stays this browser\'s', () => {
    const agreed = withOptions(MAIN)
    const local = { ...agreed, wordsPerMinute: 400 }
    const merged = merge(agreed, local, { ...agreed, darkSkin: true }, syncedKeys(OPTION_DEFAULTS).filter(key => key !== 'rules' && key !== 'workMarks'))
    assert.deepEqual(merged.rules, local.rules)
    assert.deepEqual(merged.workMarks, local.workMarks)
    assert.equal(merged.darkSkin, true)
  })

  test('against a base that says nothing of a setting, its default is the base', () => {
    const local = withOptions({ rules: { ...rulesFixture(0), filters: [rule('Mine')] } })
    const theirs = withOptions({ rules: { ...rulesFixture(0), filters: [rule('Theirs')] }, wordsPerMinute: 150 })
    const merged = mergeSynced({ base: {}, local, remote: incoming(theirs, local), defaults: OPTION_DEFAULTS })
    assert.deepEqual(values(merged), ['Theirs', 'Mine'])
    assert.equal(merged.wordsPerMinute, 150)
  })

  test('the result hashes as the incoming copy does when nothing here was unsent', () => {
    const agreed = withOptions(MAIN)
    const theirs = withOptions({ ...MAIN, rules: rulesFixture(2), workMarks: marksFixture(range(300, 4)) })
    const hashed = options => canonicalStringify(pruneToSynced(options, OPTION_DEFAULTS))
    assert.equal(hashed(merge(agreed, agreed, theirs)), hashed(theirs))
  })
})
