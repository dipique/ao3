import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

// Node strips the TS types on import; listUrl.ts is pure (no `#common`, no
// `browser`, no DOM) and declares nothing that emits at runtime, so it loads
// with a plain `node --test`.
import { isPageOf, newestUpdatedFirst, withPage } from '../../src/common/listUrl.ts'

const READINGS = 'https://archiveofourown.org/users/someone/readings?show=to-read'

describe('withPage', () => {
  test('adds a page to a listing that has none', () => {
    assert.equal(
      withPage(READINGS, 3),
      'https://archiveofourown.org/users/someone/readings?show=to-read&page=3',
    )
  })

  test('replaces a page the stored URL already carried', () => {
    // A snapshot can be captured from page 3; refreshing it must still start at 1.
    assert.equal(
      withPage(`${READINGS}&page=7`, 1),
      'https://archiveofourown.org/users/someone/readings?show=to-read&page=1',
    )
  })

  test('never leaves two page parameters behind', () => {
    const url = new URL(withPage(`${READINGS}&page=7`, 2))
    assert.deepEqual(url.searchParams.getAll('page'), ['2'])
  })

  test('keeps every other parameter', () => {
    // The whole point for a text search: the query is the listing's identity.
    const search = 'https://archiveofourown.org/works/search?work_search%5Bquery%5D=bees&work_search%5Bsort_column%5D=revised_at&page=4'
    const url = new URL(withPage(search, 2))
    assert.equal(url.searchParams.get('work_search[query]'), 'bees')
    assert.equal(url.searchParams.get('work_search[sort_column]'), 'revised_at')
    assert.equal(url.searchParams.get('page'), '2')
  })

  test('keeps the path untouched, encoding and all', () => {
    // AO3 tag paths carry their own escapes (`*s*` for a slash, %-encoding for
    // the rest); re-encoding one would point the refresh at a different tag.
    const tag = 'https://archiveofourown.org/tags/Batman%20-%20All%20Media%20Types'
    assert.equal(
      withPage(tag, 5),
      'https://archiveofourown.org/tags/Batman%20-%20All%20Media%20Types?page=5',
    )
  })

  test('keeps a fragment after the query', () => {
    assert.equal(
      withPage('https://archiveofourown.org/tags/Bees?page=2#main', 6),
      'https://archiveofourown.org/tags/Bees?page=6#main',
    )
  })

  test('refuses a relative URL rather than guessing a base', () => {
    assert.throws(() => withPage('/users/someone/readings', 2), TypeError)
  })
})

describe('isPageOf', () => {
  const LIST = 'https://archiveofourown.org/users/me/readings?show=to-read&page=4'

  test('an address with no page is page 1 of its listing', () => {
    assert.equal(isPageOf('https://archiveofourown.org/users/me/readings?show=to-read', LIST, 1), true)
  })

  test('the page it names is the one it is', () => {
    assert.equal(isPageOf('https://archiveofourown.org/users/me/readings?show=to-read&page=2', LIST, 2), true)
    assert.equal(isPageOf('https://archiveofourown.org/users/me/readings?show=to-read&page=2', LIST, 1), false)
  })

  test('the other parameters may come in any order, and nothing else may differ', () => {
    assert.equal(isPageOf('https://archiveofourown.org/works?b=2&a=1', 'https://archiveofourown.org/works?a=1&b=2&page=1', 1), true)
    assert.equal(isPageOf('https://archiveofourown.org/works?a=1', 'https://archiveofourown.org/works?a=1&b=2', 1), false)
    assert.equal(isPageOf('https://archiveofourown.org/users/me/readings', LIST, 1), false)
    assert.equal(isPageOf('https://archiveofourown.org/users/me/readings?show=to-read#main', LIST, 1), true)
  })
})

describe('newestUpdatedFirst', () => {
  const TAG = 'https://archiveofourown.org/tags/Bees/works'
  const SEARCH = 'https://archiveofourown.org/works/search?work_search%5Bquery%5D=bees'

  test('a listing sorted by date updated, newest first, is', () => {
    assert.equal(newestUpdatedFirst(`${TAG}?work_search%5Bsort_column%5D=revised_at`, false), true)
    assert.equal(newestUpdatedFirst(`${TAG}?work_search[sort_column]=revised_at&work_search[sort_direction]=desc`, false), true)
  })

  test('so is one left to a default that sorts that way', () => {
    assert.equal(newestUpdatedFirst(TAG, true), true)
    assert.equal(newestUpdatedFirst(SEARCH, false), false)
  })

  test('oldest first, or by anything else, is not', () => {
    assert.equal(newestUpdatedFirst(`${TAG}?work_search[sort_column]=revised_at&work_search[sort_direction]=asc`, true), false)
    assert.equal(newestUpdatedFirst(`${TAG}?work_search[sort_column]=kudos_count`, true), false)
  })
})
