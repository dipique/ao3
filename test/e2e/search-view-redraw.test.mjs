import assert from 'node:assert/strict'
import { after, before, describe, test } from 'node:test'

import { loadModuleInPage, skipWithoutChrome } from '../siteExport/helpers.mjs'
import { installMock } from './helpers.mjs'
import { blurbHtml } from './trackedReview.mjs'

/**
 * Drawing given works of a view again where they are (`SearchView.redraw`), as
 * a mark set on them asks: the view module on its own, in a real DOM, over
 * nine works, three to a page, with a work-text search applied.
 */
describe('search view: drawing works again in place', { skip: skipWithoutChrome }, () => {
  let page
  let close

  before(async () => {
    ({ page, close } = await loadModuleInPage('test/e2e/searchViewEntry.ts', 'SV', { prepare: blank => blank.evaluate(installMock, {}) }))
    await page.evaluate(() => {
      const base = document.createElement('base')
      base.href = 'https://archiveofourown.org/'
      document.head.append(base)
    })
  }, { timeout: 120000 })

  after(async () => close?.())

  /**
   * Open a view on page 2, go back to page 1, draw `ids` again, and say what
   * page 1 shows: each work on it, and whether it has its excerpt.
   */
  const redrawn = ids => page.evaluate(async (input) => {
    const works = input.works.map((html, i) => {
      const template = document.createElement('template')
      template.innerHTML = html
      return window.SV.parseWork(document.adoptNode(template.content.firstElementChild), i + 1)
    })
    const ids = works.map(work => work.workId)
    const textSearch = {
      has: () => true,
      search: async searched => ({ hits: new Set(searched), searched: searched.length, unavailable: 0 }),
      snippet: async () => ({ before: 'a ', match: 'dragon', after: ' flew', clippedStart: false, clippedEnd: false }),
    }
    const view = window.SV.createSearchView(works, {}, {
      perPage: 3,
      defaultStatus: [],
      textSearch,
      initialState: {
        filter: window.SV.emptyFilterState(),
        pageIndex: 1,
        facetQueries: {},
        collapsedFacets: [],
        releasedAutoExcludes: [],
        openSelections: {},
        workText: { query: 'dragon', hits: ids },
      },
    })
    document.body.replaceChildren(view.el)
    const settle = () => new Promise(resolve => setTimeout(resolve))
    await settle()
    const button = [...view.el.querySelectorAll('.AO3E--search-view--pager button')].find(b => b.textContent.trim() === '1')
    button.click()
    await settle()
    view.redraw(new Set(input.ids))
    await settle()
    return [...view.el.querySelectorAll('.AO3E--search-view--results > li.blurb:not(.AO3E--search-view--hidden)')]
      .map(li => ({ id: li.id.replace('work_', ''), excerpt: li.querySelector('.AO3E--search-view--snippet mark')?.textContent ?? null }))
  }, { works: Array.from({ length: 9 }, (_, i) => blurbHtml({ id: String(i + 1), dateText: '01 Oct 2026' })), ids })

  test('a work drawn on a page the reader has left stays off the page on screen', async () => {
    const shown = await redrawn(['4'])
    assert.deepEqual(shown.map(work => work.id), ['1', '2', '3'])
  })

  test('a work drawn again keeps its excerpt', async () => {
    const shown = await redrawn(['2'])
    assert.deepEqual(shown, [
      { id: '1', excerpt: 'dragon' },
      { id: '2', excerpt: 'dragon' },
      { id: '3', excerpt: 'dragon' },
    ])
  })
})
