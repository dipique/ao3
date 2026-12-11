import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import { tagSetIndex } from '../../src/common/tagSets.ts'
// Node 25 strips the TS types on import; engine.ts is DOM-free and its only
// runtime import is the pure textQuery.ts, so it loads without a build or a DOM.
import {
  applyFilters,
  buildFacets,
  buildFilteredFacets,
  cloneFilterState,
  completionOf,
  computeView,
  DELETED,
  emptyFilterState,
  FACET_KEYS,
  facetValueKey,
  facetValues,
  layoutStablePages,
  matches,
  orderFacetKeys,
  parseRangeBound,
  RANGE_KEYS,
  readerFilter,
  selectCompletion,
  sortWorks,
  tagSetView,
  tagsOf,
  VIEW_ONLY_KEYS,
  WIP_VALUE,
} from '../../src/content_script/searchView/engine.ts'

/** Minimal work-like object — the engine only reads plain fields, never `el`. */
function work(overrides = {}) {
  return {
    el: null,
    workId: String(overrides.workId ?? Math.floor(Math.random() * 1e6)),
    title: 'Untitled',
    authors: [{ userId: 'someone', text: 'someone' }],
    summaryText: '',
    language: 'English',
    words: 1000,
    chapters: { written: 1, total: 1 },
    complete: true,
    kudos: 0,
    hits: 0,
    comments: 0,
    bookmarks: 0,
    dateUpdated: 0,
    dateText: '',
    markedOrder: 0,
    fandoms: [],
    rating: 'General Audiences',
    warnings: ['No Archive Warnings Apply'],
    categories: [],
    relationships: [],
    characters: [],
    freeforms: [],
    restricted: false,
    ...overrides,
  }
}

const works = [
  work({ workId: '1', title: 'Alpha', words: 500, kudos: 10, fandoms: ['Naruto'], freeforms: ['Fluff'], markedOrder: 0, rating: 'Teen And Up Audiences' }),
  work({ workId: '2', title: 'Bravo', words: 5000, kudos: 99, fandoms: ['Naruto', 'Bleach'], freeforms: ['Angst'], markedOrder: 1, complete: false }),
  work({ workId: '3', title: 'charlie', words: 50000, kudos: 1, fandoms: ['Bleach'], freeforms: ['Fluff', 'Angst'], markedOrder: 2, language: 'Français' }),
]

describe('searchView in-memory engine', () => {
  test('buildFacets counts values across the set', () => {
    const facets = buildFacets(works)
    const fandoms = Object.fromEntries(facets.fandoms.map(f => [f.value, f.count]))
    assert.equal(fandoms.Naruto, 2)
    assert.equal(fandoms.Bleach, 2)
    const freeforms = Object.fromEntries(facets.freeforms.map(f => [f.value, f.count]))
    assert.equal(freeforms.Fluff, 2)
    assert.equal(freeforms.Angst, 2)
    // An unstamped work's status is derived from `complete`.
    const status = Object.fromEntries(facets.status.map(f => [f.value, f.count]))
    assert.equal(status.Ready, 2)
    assert.equal(status[WIP_VALUE], 1)
  })

  test('include facet is OR within a group', () => {
    const state = emptyFilterState()
    state.facets.fandoms.include.add('Bleach')
    const result = applyFilters(works, state)
    assert.deepEqual(result.map(w => w.workId).sort(), ['2', '3'])
  })

  test('require is AND within a group', () => {
    // work 3 has both Fluff and Angst; work 1 only Fluff; work 2 only Angst.
    const state = emptyFilterState()
    state.facets.freeforms.require.add('Fluff')
    state.facets.freeforms.require.add('Angst')
    const result = applyFilters(works, state)
    assert.deepEqual(result.map(w => w.workId), ['3'])
  })

  test('require composes with exclude (exclude still wins)', () => {
    const state = emptyFilterState()
    state.facets.freeforms.require.add('Fluff') // works 1 and 3
    state.facets.fandoms.exclude.add('Bleach') // drops work 3
    assert.deepEqual(applyFilters(works, state).map(w => w.workId), ['1'])
  })

  test('computeView resultCounts count the visible set (require preview)', () => {
    const state = emptyFilterState()
    state.facets.fandoms.include.add('Naruto') // visible: works 1 and 2
    const { visible, resultCounts } = computeView(works, state)
    assert.deepEqual([...visible].map(w => w.workId).sort(), ['1', '2'])
    // Among the two visible works, Fluff is on work 1 and Angst on work 2.
    assert.equal(resultCounts.freeforms.get('Fluff'), 1)
    assert.equal(resultCounts.freeforms.get('Angst'), 1)
    // Requiring Naruto leaves both visible works (its drill-down stays 2).
    assert.equal(resultCounts.fandoms.get('Naruto'), 2)
    // Bleach is on only one of the visible works (work 2).
    assert.equal(resultCounts.fandoms.get('Bleach'), 1)
  })

  test('across groups facets are AND', () => {
    const state = emptyFilterState()
    state.facets.fandoms.include.add('Naruto')
    state.facets.freeforms.include.add('Angst')
    const result = applyFilters(works, state)
    assert.deepEqual(result.map(w => w.workId), ['2'])
  })

  test('exclude wins over include', () => {
    const state = emptyFilterState()
    state.facets.freeforms.include.add('Fluff') // works 1 and 3
    state.facets.fandoms.exclude.add('Bleach') // drops work 3
    const result = applyFilters(works, state)
    assert.deepEqual(result.map(w => w.workId), ['1'])
  })

  test('free-text matches across title and tags, all terms required', () => {
    assert.equal(matches(works[0], { ...emptyFilterState(), text: 'alpha' }), true)
    assert.equal(matches(works[0], { ...emptyFilterState(), text: 'naruto fluff' }), true)
    assert.equal(matches(works[0], { ...emptyFilterState(), text: 'naruto angst' }), false)
  })

  test('free text reads OR, NOT and parentheses', () => {
    const shown = text => applyFilters(works, { ...emptyFilterState(), text }).map(w => w.workId)
    assert.deepEqual(shown('alpha OR charlie'), ['1', '3'])
    assert.deepEqual(shown('fluff NOT bleach'), ['1'])
    assert.deepEqual(shown('NOT naruto'), ['3'])
    assert.deepEqual(shown('(alpha OR charlie) angst'), ['3'])
  })

  test('computeView reads the free text as matches does', () => {
    for (const text of ['alpha OR charlie', 'fluff NOT bleach', '(alpha OR charlie) angst', '"naruto"']) {
      const { visible } = computeView(works, { ...emptyFilterState(), text })
      assert.deepEqual([...visible].map(w => w.workId).sort(), applyFilters(works, { ...emptyFilterState(), text }).map(w => w.workId).sort(), text)
    }
  })

  test('a quoted phrase has to appear as written', () => {
    const phrase = { ...emptyFilterState(), text: '"slow burn"' }
    assert.equal(matches(work({ summaryText: 'It is a slow burn.' }), phrase), true)
    assert.equal(matches(work({ summaryText: 'Slow to burn.' }), phrase), false)
    assert.equal(computeView([work({ summaryText: 'It is a slow burn.' })], phrase).visible.size, 1)
  })

  test('a quoted word has to stand whole in a field', () => {
    const word = { ...emptyFilterState(), text: '"ron"' }
    assert.equal(matches(work({ title: 'Ron' }), word), true)
    assert.equal(matches(work({ title: 'Aaron' }), word), false)
  })

  test('a phrase reads across a line break, but never from one field into the next', () => {
    const phrase = { ...emptyFilterState(), text: '"slow burn"' }
    assert.equal(matches(work({ summaryText: 'A slow\n\nburn.' }), phrase), true)
    assert.equal(matches(work({ title: 'Slow', freeforms: ['Burn'] }), phrase), false)
  })

  test('a curly apostrophe in a blurb answers a straight one in the box', () => {
    assert.equal(matches(work({ summaryText: 'They don’t talk.' }), { ...emptyFilterState(), text: 'don\'t' }), true)
  })

  test('word-count bounds are inclusive', () => {
    const state = { ...emptyFilterState(), wordsMin: 1000, wordsMax: 10000 }
    assert.deepEqual(applyFilters(works, state).map(w => w.workId), ['2'])
  })

  describe('kudos % bounds', () => {
    const kudosWorks = [
      work({ workId: 'a', kudos: 21, hits: 400 }), // exactly 5.25 %
      work({ workId: 'b', kudos: 10, hits: 100 }), // 10 %
      work({ workId: 'c', kudos: 1, hits: 100 }), // 1 %
      work({ workId: 'd', kudos: 0, hits: 0 }), // unread: 0 %, as it sorts
    ]
    const shown = bounds => applyFilters(kudosWorks, { ...emptyFilterState(), ...bounds }).map(w => w.workId).sort()

    test('are inclusive, to the hundredth of a percent', () => {
      assert.deepEqual(shown({ kudosPctMin: 5.25 }), ['a', 'b'])
      assert.deepEqual(shown({ kudosPctMax: 5.25 }), ['a', 'c', 'd'])
      assert.deepEqual(shown({ kudosPctMin: 5.26 }), ['b'])
      assert.deepEqual(shown({ kudosPctMax: 5.24 }), ['c', 'd'])
    })

    test('count a work with no hits as 0 %', () => {
      assert.deepEqual(shown({ kudosPctMin: 0, kudosPctMax: 0 }), ['d'])
      assert.deepEqual(shown({ kudosPctMin: 0.01 }), ['a', 'b', 'c'])
    })

    test('either bound alone leaves the other side open', () => {
      assert.deepEqual(shown({ kudosPctMin: 2, kudosPctMax: null }), ['a', 'b'])
      assert.deepEqual(shown({ kudosPctMin: null, kudosPctMax: null }), ['a', 'b', 'c', 'd'])
    })
  })

  describe('score bounds', () => {
    const scored = [
      work({ workId: 'a', score: -3 }),
      work({ workId: 'b', score: 0 }),
      work({ workId: 'c', score: 4 }),
      work({ workId: 'd' }), // never scored: 0, as it sorts
    ]
    const shown = bounds => applyFilters(scored, { ...emptyFilterState(), ...bounds }).map(w => w.workId).sort()

    test('are inclusive and take negative bounds', () => {
      assert.deepEqual(shown({ scoreMin: -3, scoreMax: 0 }), ['a', 'b', 'd'])
      assert.deepEqual(shown({ scoreMax: -1 }), ['a'])
      assert.deepEqual(shown({ scoreMin: 1 }), ['c'])
    })

    test('count a work never scored as 0', () => {
      assert.deepEqual(shown({ scoreMin: 0, scoreMax: 0 }), ['b', 'd'])
    })
  })

  describe('parseRangeBound', () => {
    test('an empty or unreadable box is no bound', () => {
      for (const key of RANGE_KEYS) {
        assert.equal(parseRangeBound(key, ''), null, key)
        assert.equal(parseRangeBound(key, '   '), null, key)
        assert.equal(parseRangeBound(key, 'abc'), null, key)
      }
    })

    test('a word count is a whole, non-negative number, its separators ignored', () => {
      assert.equal(parseRangeBound('words', '1,000'), 1000)
      assert.equal(parseRangeBound('words', '5000'), 5000)
    })

    test('a kudos % keeps two decimal places', () => {
      assert.equal(parseRangeBound('kudosPct', '5.25'), 5.25)
      assert.equal(parseRangeBound('kudosPct', '5.256'), 5.26)
      assert.equal(parseRangeBound('kudosPct', '7'), 7)
      assert.equal(parseRangeBound('kudosPct', '-1'), null)
    })

    test('a score is a whole number of either sign', () => {
      assert.equal(parseRangeBound('score', '-4'), -4)
      assert.equal(parseRangeBound('score', '12'), 12)
      assert.equal(parseRangeBound('score', '2.6'), 3)
    })
  })

  test('sort by words ascending and descending', () => {
    assert.deepEqual(sortWorks(works, 'words', 'asc').map(w => w.workId), ['1', '2', '3'])
    assert.deepEqual(sortWorks(works, 'words', 'desc').map(w => w.workId), ['3', '2', '1'])
  })

  test('sort by title is case-insensitive (natural collation)', () => {
    // "charlie" should sort after "Bravo" despite lowercasing.
    assert.deepEqual(sortWorks(works, 'title', 'asc').map(w => w.title), ['Alpha', 'Bravo', 'charlie'])
  })

  test('default sort is marked order', () => {
    const result = applyFilters(works, emptyFilterState())
    assert.deepEqual(result.map(w => w.markedOrder), [0, 1, 2])
  })

  test('buildFilteredFacets with no filter matches the full-set counts', () => {
    const filtered = buildFilteredFacets(works, emptyFilterState())
    assert.equal(filtered.fandoms.get('Naruto'), 2)
    assert.equal(filtered.fandoms.get('Bleach'), 2)
    assert.equal(filtered.freeforms.get('Fluff'), 2)
    assert.equal(filtered.freeforms.get('Angst'), 2)
  })

  test('drill-down counts shrink to the filtered subset', () => {
    // wordsMin 1000 keeps works 2 (5000) and 3 (50000).
    const filtered = buildFilteredFacets(works, { ...emptyFilterState(), wordsMin: 1000 })
    assert.equal(filtered.fandoms.get('Naruto'), 1) // only work 2
    assert.equal(filtered.fandoms.get('Bleach'), 2) // works 2 and 3
  })

  test('a group\'s own selection is ignored when counting that group', () => {
    const state = emptyFilterState()
    state.facets.fandoms.include.add('Naruto')
    const filtered = buildFilteredFacets(works, state)
    // Selecting Naruto must NOT zero out its sibling values in the same group,
    // so the user can still see what picking Bleach (OR) would add.
    assert.equal(filtered.fandoms.get('Naruto'), 2)
    assert.equal(filtered.fandoms.get('Bleach'), 2)
    // Other groups DO narrow to the Naruto works (1 and 2).
    assert.equal(filtered.freeforms.get('Fluff'), 1) // work 1
    assert.equal(filtered.freeforms.get('Angst'), 1) // work 2
  })

  test('an exclude narrows other groups but not its own counts', () => {
    const state = emptyFilterState()
    state.facets.fandoms.exclude.add('Bleach') // drops works 2 and 3
    const filtered = buildFilteredFacets(works, state)
    assert.equal(filtered.fandoms.get('Bleach'), 2) // own group ignores the exclude
    assert.equal(filtered.freeforms.get('Fluff'), 1) // only work 1 remains
    assert.equal(filtered.freeforms.get('Angst'), undefined)
  })

  // cloneFilterState backs the view-state snapshot used to reopen the view after
  // a global re-run; the clone must be fully independent of the original.
  test('cloneFilterState deep-copies, leaving the original untouched', () => {
    const original = emptyFilterState()
    original.text = 'naruto'
    original.facets.fandoms.include.add('Naruto')
    original.facets.freeforms.exclude.add('Angst')
    original.wordsMin = 100
    original.wordsMax = 5000
    original.kudosPctMin = 2.5
    original.scoreMax = -1
    original.sort = 'kudos'
    original.dir = 'desc'

    const copy = cloneFilterState(original)
    assert.equal(copy.text, 'naruto')
    assert.deepEqual([...copy.facets.fandoms.include], ['Naruto'])
    assert.deepEqual([...copy.facets.freeforms.exclude], ['Angst'])
    assert.deepEqual([copy.wordsMin, copy.wordsMax, copy.sort, copy.dir], [100, 5000, 'kudos', 'desc'])
    assert.deepEqual([copy.kudosPctMin, copy.kudosPctMax, copy.scoreMin, copy.scoreMax], [2.5, null, null, -1])

    // Mutating the copy must not bleed into the original (independent Sets).
    copy.text = 'changed'
    copy.facets.fandoms.include.add('Bleach')
    assert.equal(original.text, 'naruto')
    assert.deepEqual([...original.facets.fandoms.include], ['Naruto'])
  })

  // computeView is the optimized hot path; it must stay equivalent to running
  // applyFilters (as a set) and buildFilteredFacets separately.
  test('computeView matches applyFilters + buildFilteredFacets for varied states', () => {
    const mkState = (mut) => {
      const s = emptyFilterState()
      mut?.(s)
      return s
    }
    const states = [
      emptyFilterState(),
      mkState((s) => { s.text = 'naruto fluff' }),
      mkState((s) => { s.wordsMin = 1000 }),
      mkState((s) => { s.kudosPctMin = 50 }),
      mkState((s) => { s.scoreMax = -1 }),
      mkState(s => s.facets.fandoms.include.add('Naruto')),
      mkState(s => s.facets.fandoms.exclude.add('Bleach')),
      mkState((s) => {
        s.facets.fandoms.include.add('Naruto')
        s.facets.freeforms.exclude.add('Angst')
      }),
    ]
    for (const state of states) {
      const { visible, facetCounts } = computeView(works, state)
      const expectedVisible = new Set(applyFilters(works, state))
      assert.deepEqual([...visible].map(w => w.workId).sort(), [...expectedVisible].map(w => w.workId).sort())
      const expectedCounts = buildFilteredFacets(works, state)
      for (const key of Object.keys(expectedCounts))
        assert.deepEqual([...facetCounts[key].entries()].sort(), [...expectedCounts[key].entries()].sort())
    }
  })
})

describe('the status facet', () => {
  test('an unstamped work reads as Ready when it is complete', () => {
    // Untracked works — everything on a to-read list that isn't marked ongoing —
    // are ready to read by definition, and the fallback is also what keeps every
    // other test in this file (whose factory has no statuses field) honest.
    assert.deepEqual(facetValues(work(), 'status'), ['Ready'])
  })

  test('an unstamped work still says what it is: in progress, deleted', () => {
    assert.deepEqual(facetValues(work({ complete: false }), 'status'), [WIP_VALUE])
    assert.deepEqual(facetValues(work({ deleted: { at: 1 } }), 'status'), ['Ready', DELETED])
  })

  test('precomputed values are used as-is', () => {
    // The host stamps these in a post-pass; the engine never derives them, since
    // they depend on the mark table, the saved-work index and today's date.
    assert.deepEqual(
      facetValues(work({ statuses: ['Ongoing', 'Waiting'] }), 'status'),
      ['Ongoing', 'Waiting'],
    )
  })

  test('filtering to Ready drops the works that are not', () => {
    const set = [
      work({ workId: '1', markedOrder: 0 }),
      work({ workId: '2', markedOrder: 1, statuses: ['Ongoing', 'Waiting'] }),
      work({ workId: '3', markedOrder: 2, statuses: ['Ongoing', 'Caught up'] }),
    ]
    const state = emptyFilterState()
    state.facets.status.include.add('Ready')
    assert.deepEqual(applyFilters(set, state).map(w => w.workId), ['1'])
  })

  test('a work carries several statuses at once, so require and exclude both bite', () => {
    // The point of merging readiness and the marks into one group: "ongoing and
    // still ready" is an AND within it, which only `require` can express.
    const set = [
      work({ workId: '1', markedOrder: 0, statuses: ['Ongoing', 'Ready'] }),
      work({ workId: '2', markedOrder: 1, statuses: ['Ongoing', 'Caught up'] }),
      work({ workId: '3', markedOrder: 2, statuses: ['Unread', 'Ready'] }),
    ]
    const required = emptyFilterState()
    required.facets.status.require.add('Ongoing')
    required.facets.status.require.add('Ready')
    assert.deepEqual(applyFilters(set, required).map(w => w.workId), ['1'])

    // Excluding Unread is how you ask for "everything I've formed a view on".
    const excluded = emptyFilterState()
    excluded.facets.status.exclude.add('Unread')
    assert.deepEqual(applyFilters(set, excluded).map(w => w.workId), ['1', '2'])
  })
})

describe('completion in the status facet', () => {
  /** A status selection from `{ include, exclude, require }` value lists. */
  const sel = ({ include = [], exclude = [], require = [] } = {}) =>
    ({ include: new Set(include), exclude: new Set(exclude), require: new Set(require) })

  test('an empty selection shows both sides', () => {
    assert.equal(completionOf(sel()), null)
  })

  test('excluding works in progress is complete only; including or requiring them alone is in progress only', () => {
    assert.equal(completionOf(sel({ exclude: [WIP_VALUE] })), 'complete')
    assert.equal(completionOf(sel({ exclude: [WIP_VALUE, 'Read'] })), 'complete')
    assert.equal(completionOf(sel({ include: [WIP_VALUE] })), 'incomplete')
    assert.equal(completionOf(sel({ require: [WIP_VALUE] })), 'incomplete')
    assert.equal(completionOf(sel({ include: ['Unread'], require: [WIP_VALUE] })), 'incomplete')
  })

  test('works in progress included beside another value, or both required and excluded, is no single choice', () => {
    assert.equal(completionOf(sel({ include: [WIP_VALUE, 'Unread'] })), null)
    assert.equal(completionOf(sel({ exclude: [WIP_VALUE], require: [WIP_VALUE] })), null)
    assert.equal(completionOf(sel({ include: ['Ready'] })), null)
  })

  test('each choice writes a selection that reads back as it, and leaves the other values alone', () => {
    for (const choice of ['complete', 'incomplete', null]) {
      const selection = sel({ include: ['Unread', WIP_VALUE], exclude: ['Read'] })
      selectCompletion(selection, choice)
      assert.equal(completionOf(selection), choice)
      assert.ok(selection.include.has('Unread'), 'other included values stay')
      assert.ok(selection.exclude.has('Read'), 'other excluded values stay')
    }
  })

  test('complete only lets complete works through', () => {
    const state = emptyFilterState()
    selectCompletion(state.facets.status, 'complete')
    assert.deepEqual(applyFilters(works, state).map(w => w.workId), ['1', '3'])
    selectCompletion(state.facets.status, 'incomplete')
    assert.deepEqual(applyFilters(works, state).map(w => w.workId), ['2'])
  })
})

describe('the list-source facet', () => {
  test('reads the sources the host stamped, and is empty without them', () => {
    assert.deepEqual(facetValues(work({ sources: ['Hurt/comfort', 'coffee'] }), 'source'), ['Hurt/comfort', 'coffee'])
    // Every view but a merged one leaves it unset, which is what keeps the group
    // out of the sidebar there: no values, no group.
    assert.deepEqual(facetValues(work(), 'source'), [])
    assert.deepEqual(buildFacets([work(), work()]).source, [])
  })
})

describe('the saved facet order', () => {
  test('no saved order is the default one', () => {
    assert.deepEqual(orderFacetKeys(undefined), FACET_KEYS)
    assert.deepEqual(orderFacetKeys([]), FACET_KEYS)
  })

  test('a saved order is kept, and unknown keys in it are dropped', () => {
    const saved = [...FACET_KEYS].reverse()
    assert.deepEqual(orderFacetKeys([...saved, 'kudos-per-word']), saved)
  })

  test('a key the saved order never heard of lands at its default position', () => {
    // What a reader who reordered their groups before `source` existed has
    // stored. It belongs between status and rating, as it does for everyone
    // else — not at the bottom, under Language.
    const saved = FACET_KEYS.filter(key => key !== 'source')
    assert.deepEqual(orderFacetKeys(saved), FACET_KEYS)

    // And relative to where its predecessors actually are now, not to where
    // they started: status has been dragged to the end, so source follows it.
    const moved = [...saved.filter(key => key !== 'status'), 'status']
    assert.deepEqual(orderFacetKeys(moved), [...moved, 'source'])
  })

  test('a key with none of its predecessors saved goes to the front', () => {
    assert.deepEqual(orderFacetKeys(['language']), ['status', 'source', 'rating', 'warnings', 'categories', 'fandoms', 'relationships', 'characters', 'freeforms', 'language'])
  })

  test('every key comes back exactly once, whatever the saved order says', () => {
    for (const saved of [['language', 'language', 'status'], ['freeforms'], [...FACET_KEYS].reverse()]) {
      const ordered = orderFacetKeys(saved)
      assert.deepEqual([...ordered].sort(), [...FACET_KEYS].sort())
    }
  })
})

describe('a frozen page layout', () => {
  /** `layoutStablePages` over `sorted`, with `visible` named by work id. */
  const lay = (order, sorted, visibleIds) =>
    layoutStablePages(order, sorted, new Set(sorted.filter(w => visibleIds.includes(w.workId))))

  const five = ['1', '2', '3', '4', '5'].map(workId => work({ workId }))

  test('with everything still passing, it is the order itself', () => {
    const { ordered, dropped } = lay(['1', '2', '3', '4', '5'], five, ['1', '2', '3', '4', '5'])
    assert.deepEqual(ordered.map(w => w.workId), ['1', '2', '3', '4', '5'])
    assert.equal(dropped.size, 0)
  })

  test('a work that stopped passing keeps its slot instead of letting the rest slide back', () => {
    // The point of the whole exercise: without the freeze, 4 and 5 move up a
    // place each and whatever was first on the next page lands on the last one.
    const { ordered, dropped } = lay(['1', '2', '3', '4', '5'], five, ['1', '2', '4', '5'])
    assert.deepEqual(ordered.map(w => w.workId), ['1', '2', '3', '4', '5'])
    assert.deepEqual([...dropped.keys()].map(w => w.workId), ['3'])
  })

  test('the reason separates the reader’s rules from the reader’s filter', () => {
    const hidden = work({ workId: 'h', hidden: true })
    const handed = work({ workId: 'f', filtered: true })
    const unmatched = work({ workId: 'u' })
    const { dropped } = lay(['h', 'f', 'u'], [hidden, handed, unmatched], [])
    assert.equal(dropped.get(hidden), 'hidden')
    // Handed to the view's own filter by the hide pass is still a rule hiding it.
    assert.equal(dropped.get(handed), 'hidden')
    assert.equal(dropped.get(unmatched), 'filtered')
  })

  test('an id nothing answers to any more takes its slot with it', () => {
    const { ordered, dropped } = lay(['1', 'gone', '2'], [five[0], five[1]], ['1', '2'])
    assert.deepEqual(ordered.map(w => w.workId), ['1', '2'])
    assert.equal(dropped.size, 0)
  })

  test('a repeated id claims one slot', () => {
    const { ordered } = lay(['1', '1', '2'], five, ['1', '2', '3', '4', '5'])
    // 3–5 are newcomers as far as this order is concerned, so they follow.
    assert.deepEqual(ordered.map(w => w.workId), ['1', '2', '3', '4', '5'])
  })

  test('a work the order never heard of goes where the sort puts it', () => {
    const { ordered, dropped } = lay(['1', '3', '5'], five, ['1', '2', '3', '4', '5'])
    assert.deepEqual(ordered.map(w => w.workId), ['1', '2', '3', '4', '5'])
    assert.equal(dropped.size, 0)
  })

  test('one sorted after every work held goes on the end', () => {
    const { ordered } = lay(['1', '2'], five, ['1', '2', '3', '4', '5'])
    assert.deepEqual(ordered.map(w => w.workId), ['1', '2', '3', '4', '5'])
  })

  describe('with the reader part-way through the pages', () => {
    const ten = Array.from({ length: 10 }, (_, i) => work({ workId: String(i + 1) }))
    const all = ten.map(w => w.workId)
    /** Pages of three, the reader on the third: slots 6 onward. */
    const layAt = (order, visibleIds, opts = {}) =>
      layoutStablePages(order, ten, new Set(ten.filter(w => visibleIds.includes(w.workId))), { pageStart: 6, ...opts })

    test('a work sorted onto the page on screen, or a later one, goes in its place', () => {
      const order = all.filter(id => id !== '8' && id !== '10')
      assert.deepEqual(layAt(order, all).ordered.map(w => w.workId), all)
    })

    test('one sorted onto a page already read goes first on the page on screen instead', () => {
      const order = all.filter(id => id !== '2')
      const { ordered } = layAt(order, all)
      assert.deepEqual(ordered.map(w => w.workId), ['1', '3', '4', '5', '6', '7', '2', '8', '9', '10'])
      assert.deepEqual(ordered.slice(0, 6).map(w => w.workId), order.slice(0, 6), 'no page before the one on screen changes')
    })

    test('a page on screen past the end takes a newcomer on the end', () => {
      const order = all.filter(id => id !== '2')
      const { ordered } = layAt(order, all, { pageStart: 30 })
      assert.deepEqual(ordered.map(w => w.workId), [...order, '2'])
    })

    test('a newcomer beside a gone slot goes where the sort puts it, the slot kept', () => {
      const order = all.filter(id => id !== '8')
      const { ordered, dropped } = layAt(order, all.filter(id => id !== '9'), { gone: new Set(['9']) })
      assert.deepEqual(ordered.map(w => w.workId), all)
      assert.equal(dropped.get(ten[8]), 'gone')
    })

    test('several such works keep their order among themselves', () => {
      const order = all.filter(id => id !== '2' && id !== '4')
      const { ordered } = layAt(order, all)
      assert.deepEqual(ordered.slice(6, 8).map(w => w.workId), ['2', '4'])
      assert.deepEqual(ordered.slice(0, 6).map(w => w.workId), order.slice(0, 6))
    })
  })

  describe('a work marked gone', () => {
    test('keeps its slot, drawn as gone', () => {
      const { ordered, dropped } = layoutStablePages(['1', '2', '3'], five.slice(0, 3), new Set([five[0], five[2]]), { gone: new Set(['2']) })
      assert.deepEqual(ordered.map(w => w.workId), ['1', '2', '3'])
      assert.equal(dropped.get(five[1]), 'gone')
    })

    test('is never given a slot it didn’t hold', () => {
      const { ordered } = layoutStablePages(['1'], five.slice(0, 2), new Set([five[0]]), { gone: new Set(['2']) })
      assert.deepEqual(ordered.map(w => w.workId), ['1'])
    })
  })

  test('a newcomer that does not pass is not added at all', () => {
    // Only the frozen slots are held open; nothing earns one by failing.
    const { ordered } = lay(['1'], five, ['1', '2'])
    assert.deepEqual(ordered.map(w => w.workId), ['1', '2'])
  })

  test('an empty order lays out exactly what passes', () => {
    const { ordered, dropped } = lay([], five, ['2', '4'])
    assert.deepEqual(ordered.map(w => w.workId), ['2', '4'])
    assert.equal(dropped.size, 0)
  })

  test('it agrees with the plain layout the view would otherwise compute', () => {
    const state = emptyFilterState()
    state.facets.fandoms.include.add('Naruto')
    const { visible } = computeView(works, state)
    const plain = sortWorks(works, state.sort, state.dir).filter(w => visible.has(w))
    const { ordered, dropped } = layoutStablePages([], sortWorks(works, state.sort, state.dir), visible)
    assert.deepEqual(ordered, plain)
    assert.equal(dropped.size, 0)
  })

  test('holding the layout across a filter that narrows it keeps every slot', () => {
    const state = emptyFilterState()
    const before = computeView(works, state)
    const order = sortWorks(works, state.sort, state.dir).filter(w => before.visible.has(w)).map(w => w.workId)
    state.facets.fandoms.include.add('Naruto')
    const after = computeView(works, state)
    const { ordered, dropped } = layoutStablePages(order, sortWorks(works, state.sort, state.dir), after.visible)
    assert.deepEqual(ordered.map(w => w.workId), order)
    // "charlie" is Bleach only, so it is the one the new filter drops.
    assert.deepEqual([...dropped.keys()].map(w => w.workId), ['3'])
    assert.deepEqual([...dropped.values()], ['filtered'])
  })
})

describe('the reader’s own filter', () => {
  /** A view's state as the view holds it: the reader's picks with the rules' exclusions written in. */
  function viewState() {
    const state = emptyFilterState()
    state.text = 'slow burn'
    state.wordsMin = 1000
    state.facets.characters.exclude.add('Draco Malfoy') // the reader's own
    state.facets.freeforms.exclude.add('Angst') // a rule's
    state.facets.freeforms.exclude.add('Mpreg') // a rule's, lifted and then put back by hand
    state.facets.fandoms.include.add('Naruto') // a rule's exclusion the reader overruled by including it
    state.facets.status.include.add('Ready')
    state.facets.source.require.add('Alpha')
    return state
  }
  const auto = new Set([
    facetValueKey('freeforms', 'Angst'),
    facetValueKey('freeforms', 'Mpreg'),
    facetValueKey('fandoms', 'Naruto'),
  ])
  const released = new Set([facetValueKey('freeforms', 'Mpreg'), facetValueKey('fandoms', 'Naruto')])

  test('the exclusions the reader’s rules imply are taken back out', () => {
    const own = readerFilter(viewState(), auto, released)
    assert.deepEqual([...own.facets.freeforms.exclude], ['Mpreg'], 'Angst is the rule’s, and goes')
    assert.deepEqual([...own.facets.characters.exclude], ['Draco Malfoy'], 'an exclusion no rule implies is the reader’s')
  })

  test('but not one the reader lifted and then put back themselves', () => {
    const own = readerFilter(viewState(), auto, released)
    assert.ok(own.facets.freeforms.exclude.has('Mpreg'))
    // Lifted and left lifted: it isn't excluded at all, and what the reader did
    // with it instead is theirs.
    assert.deepEqual([...own.facets.fandoms.include], ['Naruto'])
    assert.equal(own.facets.fandoms.exclude.size, 0)
  })

  test('status and list source are left out, but for the status facet’s completion choice', () => {
    assert.deepEqual([...VIEW_ONLY_KEYS].sort(), ['source', 'status'])
    const state = viewState()
    state.facets.status.include.add('Unread')
    state.facets.status.exclude.add(WIP_VALUE)
    state.facets.source.include.add('Alpha')
    const own = readerFilter(state, auto, released)
    assert.equal(own.facets.source.include.size, 0)
    assert.deepEqual([...own.facets.status.exclude], [WIP_VALUE])
    assert.equal(own.facets.status.include.size + own.facets.status.require.size, 0)
    assert.equal(completionOf(own.facets.status), 'complete')
  })

  test('the text box and the word count come across as they are', () => {
    const own = readerFilter(viewState(), auto, released)
    assert.equal(own.text, 'slow burn')
    assert.deepEqual([own.wordsMin, own.wordsMax], [1000, null])
  })

  test('the view’s own state is left untouched', () => {
    const state = viewState()
    readerFilter(state, auto, released)
    assert.ok(state.facets.freeforms.exclude.has('Angst'))
    assert.ok(state.facets.status.include.has('Ready'))
    assert.ok(state.facets.source.require.has('Alpha'))
  })

  test('with no rules in play it is the view’s filter, less the two view-only groups', () => {
    const state = viewState()
    const own = readerFilter(state, new Set(), new Set())
    for (const key of FACET_KEYS) {
      if (VIEW_ONLY_KEYS.includes(key))
        continue
      for (const dir of ['include', 'exclude', 'require'])
        assert.deepEqual([...own.facets[key][dir]], [...state.facets[key][dir]], `${key} ${dir}`)
    }
  })
})

describe('tags changed by tag sets', () => {
  const index = tagSetIndex({ enabled: true, sets: [{ action: 'consolidate', inputs: ['Blood & Violence', 'Gore'], outputs: [{ name: 'Blood' }] }] })
  const consolidated = (overrides) => {
    const w = work(overrides)
    w.tagView = tagSetView(w, index)
    return w
  }

  test('facets list the prime and not its synonyms, in the first synonym group', () => {
    const set = [
      consolidated({ characters: ['Gore'], freeforms: ['Blood & Violence', 'Fluff'] }),
      consolidated({ freeforms: ['Blood'] }),
    ]
    const facets = buildFacets(set)
    assert.deepEqual(facets.characters.map(f => [f.value, f.count]), [['Blood', 1]])
    assert.deepEqual(facets.freeforms.map(f => f.value).sort(), ['Blood', 'Fluff'])
    assert.deepEqual(facetValues(set[0], 'freeforms'), ['Fluff'])
  })

  test('text search reads the changed tags', () => {
    const w = consolidated({ freeforms: ['Gore'] })
    const f = emptyFilterState()
    f.text = 'blood'
    assert.equal(matches(w, f), true)
    f.text = 'gore'
    assert.equal(matches(w, f), false)
  })

  test('a work without a tag view reads its own fields, and no index leaves none', () => {
    const w = work({ freeforms: ['Gore'] })
    assert.deepEqual(tagsOf(w).freeforms, ['Gore'])
    assert.equal(tagSetView(w, null), undefined)
  })

  test('an added tag with its own type lands in that type\'s facet group', () => {
    const deconstruct = tagSetIndex({ enabled: true, sets: [{ action: 'deconstruct', inputs: ['Harry/Draco'], outputs: [{ name: 'Harry Potter', type: 'C' }] }] })
    const w = work({ relationships: ['Harry/Draco'], characters: [] })
    w.tagView = tagSetView(w, deconstruct)
    assert.deepEqual(facetValues(w, 'relationships'), [])
    assert.deepEqual(facetValues(w, 'characters'), ['Harry Potter'])
  })

  test('text search follows a re-stamped tag view', () => {
    const w = consolidated({ freeforms: ['Gore'] })
    const f = emptyFilterState()
    f.text = 'gore'
    assert.equal(matches(w, f), false)
    w.tagView = undefined
    assert.equal(matches(w, f), true)
  })
})

describe('the score sort', () => {
  test('orders works by the score the host stamped, a work without one at 0, ties broken by list order as every sort does', () => {
    const set = [
      work({ workId: '1', markedOrder: 0, score: 2 }),
      work({ workId: '2', markedOrder: 1 }),
      work({ workId: '3', markedOrder: 2, score: -3 }),
      work({ workId: '4', markedOrder: 3, score: 2 }),
    ]
    assert.deepEqual(sortWorks(set, 'score', 'desc').map(w => w.workId), ['4', '1', '2', '3'])
    assert.deepEqual(sortWorks(set, 'score', 'asc').map(w => w.workId), ['3', '2', '1', '4'])
  })
})
