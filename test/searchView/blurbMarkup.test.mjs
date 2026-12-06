import assert from 'node:assert/strict'
import { after, before, describe, test } from 'node:test'

import { loadModuleInPage, skipWithoutChrome } from '../siteExport/helpers.mjs'

/**
 * A blurb as fields and back: what the options page's blurb display test keeps
 * of a stored listing blurb, and draws again. Drawn again, it has to read as
 * the blurb it came from, since the rules, tag sets and settings it is drawn
 * under read the markup.
 */

/** A listing blurb in AO3's own markup, spacing and all. */
function listingBlurb({ anonymous = false } = {}) {
  const byline = anonymous
    ? 'Anonymous'
    : '<a rel="author" href="/users/astolat/pseuds/astolat">astolat</a>, <a rel="author" href="/users/Other/pseuds/Pen">Pen (Other)</a>'
  return `<li id="work_76137711" class="${anonymous ? 'anonymous ' : ''}work blurb group work-76137711 user-8" role="article">
  <div class="${anonymous ? 'anonymous ' : ''}header module">
    <!-- updated_at=1781199771 -->
    <h4 class="heading">
      <a href="/works/76137711">Research</a>
      by
      ${byline}
      <img alt="(Restricted)" title="Restricted" src="/images/lockblue.png" width="15" height="15">
    </h4>
    <h5 class="fandoms heading">
      <span class="landmark">Fandoms:</span>
      <a class="tag" href="/tags/Harry%20Potter%20-%20J*d*%20K*d*%20Rowling/works">Harry Potter - J. K. Rowling</a>, <a class="tag" href="/tags/Oxford%20RPF/works">Oxford RPF</a>
      &nbsp;
    </h5>
    <ul class="required-tags">
<li><a class="help symbol question modal" title="Symbols key" href="/help/symbols_key"><span class="rating-mature rating" title="Mature"><span class="text">Mature</span></span></a></li>
<li><a class="help symbol question modal" title="Symbols key" href="/help/symbols_key"><span class="warning-choosenotto warnings" title="Creator Chose Not To Use Archive Warnings"><span class="text">Creator Chose Not To Use Archive Warnings</span></span></a></li>
<li><a class="help symbol question modal" title="Symbols key" href="/help/symbols_key"><span class="category-multi category" title="F/M, Gen"><span class="text">F/M, Gen</span></span></a></li>
<li><a class="help symbol question modal" title="Symbols key" href="/help/symbols_key"><span class="complete-yes iswip" title="Complete Work"><span class="text">Complete Work</span></span></a></li>
</ul>
    <p class="datetime">21 Dec 2025</p>
  </div>
  <h6 class="landmark heading">Tags</h6>
  <ul class="tags commas">
    <li class='warnings'><strong><a class="tag" href="/tags/Choose%20Not%20To%20Use%20Archive%20Warnings/works">Creator Chose Not To Use Archive Warnings</a></strong></li><li class='relationships'><a class="tag" href="/tags/Hermione%20Granger*s*Draco%20Malfoy/works">Hermione Granger/Draco Malfoy</a></li><li class='characters'><a class="tag" href="/tags/Hermione%20Granger/works">Hermione Granger</a></li> <li class='characters'><a class="tag" href="/tags/Draco%20Malfoy/works">Draco Malfoy</a></li><li class='freeforms'><a class="tag" href="/tags/For%20Science!/works">For Science!</a></li>
  </ul>
    <h6 class="landmark heading">Summary</h6>
    <blockquote class="userstuff summary">
      <p>Ever since she’d been small, Hermione’s reward for good marks had been a rampage through a bookshop.</p>
    </blockquote>
    <h6 class="landmark heading">Series</h6>
    <ul class="series">
        <li>
          Part <strong>13</strong> of <a href="/series/390301">Harry Potter works</a>
        </li>
    </ul>
  <dl class="stats">
      <dt class="language">Language:</dt>
      <dd class="language" lang="en">English</dd>
    <dt class="words">Words:</dt>
    <dd class="words">36,337</dd>
    <dt class="chapters">Chapters:</dt>
    <dd class="chapters">1/1</dd>
    <dt class="comments">Comments:</dt>
    <dd class="comments"><a href="/works/76137711?show_comments=true#comments">614</a></dd>
    <dt class="kudos">Kudos:</dt>
    <dd class="kudos"><a href="/works/76137711#kudos">5,179</a></dd>
    <dt class="bookmarks">Bookmarks:</dt>
    <dd class="bookmarks"><a href="/works/76137711/bookmarks">1,637</a></dd>
    <dt class="hits">Hits:</dt>
    <dd class="hits">49,704</dd>
  </dl>
</li>`
}

/** A work page's meta block, as far as its series. */
const SERIES_PAGE = `<!DOCTYPE html><html><body><dl class="work meta group">
  <dt class="series">Series:</dt>
  <dd class="series">
    <span class="series"><span class="position">Part 13 of <a href="/series/390301">Harry Potter works</a></span></span>
    <span class="series"><span class="position">Part 2 of <a href="/series/77">Oxford</a></span></span>
  </dd>
</dl></body></html>`

describe('blurbs as fields', { skip: skipWithoutChrome }, () => {
  let page
  let close

  before(async () => {
    ({ page, close } = await loadModuleInPage('test/searchView/blurbMarkupEntry.ts', 'Markup', {
      stubBrowser: true,
      // The blurb keeps AO3's relative links, which a blank page has no base URL to resolve.
      prepare: p => p.evaluate(() => {
        const base = document.createElement('base')
        base.href = 'https://archiveofourown.org/'
        document.head.append(base)
      }),
    }))
  }, { timeout: 120000 })

  after(async () => {
    await close?.()
  })

  /** What the blurb's parsers read off the markup, and off the blurb drawn again from its fields. */
  const readBoth = html => page.evaluate((markup) => {
    const { buildBlurb, fieldsFromBlurb, getBlurb, parseWork } = globalThis.Markup
    const template = document.createElement('template')
    template.innerHTML = markup
    // Into the page, whose base resolves its links, as the rebuilt one is.
    const original = document.adoptNode(template.content.firstElementChild)
    const fields = fieldsFromBlurb(original)
    const rebuilt = buildBlurb(fields)
    const read = (li) => {
      const { el, ...work } = parseWork(li, 0)
      return { work, blurb: getBlurb(li) }
    }
    return { original: read(original), rebuilt: read(rebuilt), fields }
  }, html)

  test('a listing blurb drawn again from its fields reads as the blurb it came from', async () => {
    const { original, rebuilt, fields } = await readBoth(listingBlurb())
    assert.deepEqual(rebuilt, original)
    assert.deepEqual(fields.series, [{ id: '390301', name: 'Harry Potter works', part: 13 }])
    assert.equal(fields.summaryHtml, '<p>Ever since she’d been small, Hermione’s reward for good marks had been a rampage through a bookshop.</p>')
  })

  test('so does an anonymous one', async () => {
    const { original, rebuilt, fields } = await readBoth(listingBlurb({ anonymous: true }))
    assert.deepEqual(rebuilt, original)
    assert.deepEqual(fields.authors, [])
    assert.equal(rebuilt.blurb.anonymous, true)
  })

  test('a work page says which series the work is part of, and where', async () => {
    const series = await page.evaluate(html => globalThis.Markup.workPageSeries(new DOMParser().parseFromString(html, 'text/html')), SERIES_PAGE)
    assert.deepEqual(series, [
      { id: '390301', name: 'Harry Potter works', part: 13 },
      { id: '77', name: 'Oxford', part: 2 },
    ])
  })
})
