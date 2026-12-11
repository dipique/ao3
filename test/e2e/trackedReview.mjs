import { formatDay } from '../../src/common/trackedLists.ts'

/**
 * A stand-in archive for the tracked-lists review, shared by the review's e2e
 * tests. Not a test file itself.
 *
 * Everything the review reads is a works listing bounded by date: the reader's
 * own readings page for the entry point, and then each tracked list's query,
 * asked for oldest-first from a day, twenty works to a page. So the handler
 * here answers `work_search[date_from]`, `work_search[date_to]` and `page` exactly as the archive does
 * — inclusive whole UTC days — and prints the heading count the fetcher reads
 * its boundaries off.
 */

export const MS_PER_DAY = 86_400_000
const PER_PAGE = 20
/** What the archive's works search prints in place of a count and a list when it matches nothing. */
export const NO_RESULTS = 'No results found. You may want to edit your search to make it less specific.'

/** The UTC day every fixture's days are counted from. */
export const TODAY = Math.floor(Date.now() / MS_PER_DAY)

/**
 * Noon of {@link TODAY}, where the page's clock is started.
 *
 * The clock has to move — the fetch layer paces itself against elapsed time, and
 * one test winds it forward past the blurb store's grace period — but it must
 * never wander into another UTC day, or the fixture's days would stop meaning
 * what the test says they mean. Starting at noon leaves half a day of room.
 */
export const CLOCK_BASE = TODAY * MS_PER_DAY + 12 * 60 * 60_000

/**
 * Runs in the page, before anything else: a clock that starts at `base` and
 * then keeps real time, plus `window.__offset` for a test that needs to wind it
 * on. Real time rather than a frozen instant, because a paused fetch waits for
 * a clock that never advances for ever.
 */
export function installClock(base) {
  const real = Date.now
  window.__offset = 0
  const started = real()
  window.__clockBase = base
  Date.now = () => base + (real() - started) + window.__offset
}

/**
 * Wait for the review to be on screen and done: its toolbar drawn, naming the
 * range it computed and not busy with one nor still reading for it, over a
 * search view that has drawn its works and is neither loading nor refreshing
 * them.
 */
export function reviewDrawn(tab) {
  return tab.waitForFunction(() => {
    const bar = document.querySelector('.AO3E--tracked-review--bar')
    const range = bar?.querySelector('.AO3E--tracked-review--bar--range')
    const status = bar?.querySelector('.AO3E--tracked-review--bar--status')
    return !!bar && !bar.classList.contains('AO3E--tracked-review--bar--busy')
      && !!range?.textContent && !range.hasAttribute('data-ao3e-gathering')
      && !!status && status.dataset.kind !== 'pending'
      && !!document.querySelector('.AO3E--search-host .AO3E--search-view--results')
      && !document.querySelector('.AO3E--search-host--progress, .AO3E--search-view--updating-on')
  })
}

/**
 * Where the review's status line stands: its `kind` (`failed`, `pending`,
 * `current`), where a pending window is being read (`here`, `waiting`,
 * `elsewhere`, `stopped`), the lists it is about as its hover names them, and
 * what it says. Null with no status line.
 */
export function reviewStatus(tab) {
  return tab.evaluate(() => {
    const el = document.querySelector('.AO3E--tracked-review--bar--status')
    return el && { kind: el.dataset.kind, reading: el.dataset.ao3eReading ?? null, lists: el.title, text: el.textContent.trim() }
  })
}

/** Wait until the review's status line has `kind`, and is read `reading` when given ({@link reviewStatus}). */
export function statusIs(tab, kind, reading, { timeout } = {}) {
  return tab.waitForFunction((k, r) => {
    const el = document.querySelector('.AO3E--tracked-review--bar--status')
    return el?.dataset.kind === k && (r === null || el.dataset.ao3eReading === r)
  }, timeout === undefined ? {} : { timeout }, kind, reading ?? null)
}

/** Wind the page's clock on, in milliseconds. */
export function advanceClock(tab, ms) {
  return tab.evaluate(by => (window.__offset += by), ms)
}

let nextWorkId = 5000

/** Start work ids from the top again, so each test file's ids are its own. */
export function resetWorkIds(from = 5000) {
  nextWorkId = from
}

/**
 * Works for a fixture list, in the order the archive files them: `[filed,
 * count, drift, extra]` rows, each making `count` works filed that day and
 * dated `drift` days off it (the drift a real listing has between a blurb's
 * printed date and the day the archive filed it under).
 */
export function works(rows) {
  const out = []
  for (const [filed, count, drift = 0, extra = {}] of rows) {
    for (let i = 0; i < count; i++)
      out.push({ id: String(nextWorkId++), filed, dateText: formatDay(filed + drift), ...extra })
  }
  return out
}

/** Rows to build works from, or works already built (for a work two lists share). */
function worksFrom(rows) {
  return rows.length && Array.isArray(rows[0]) ? works(rows) : rows
}

/**
 * One tracked list: the stored entry, the works behind it, and how the archive
 * serves them. `key` is how a request finds its way back here — the tag's name
 * for a search by name, the query for a text search, the path otherwise.
 */
export function listing(id, rows, over = {}) {
  return {
    entry: { id, kind: 'works-filter', url: `/tags/${id}/works`, alias: id, tracked: true, since: 0, ...over.entry },
    key: `/tags/${id}/works`,
    layout: 'listing',
    works: worksFrom(rows),
    ...over.list,
  }
}

export function search(id, rows, over = {}) {
  return {
    entry: { id, kind: 'text-search', url: `/works/search?work_search[query]=${id}`, alias: id, tracked: true, since: 0, ...over.entry },
    key: id,
    layout: 'search',
    works: worksFrom(rows),
    ...over.list,
  }
}

/** A series: read whole, in series order, whatever day it is asked from. */
export function series(id, rows, over = {}) {
  return {
    entry: { id, kind: 'series-works', url: `/series/${id}`, alias: `Series ${id}`, tracked: true, since: 0, ...over.entry },
    key: `/series/${id}`,
    layout: 'series',
    works: worksFrom(rows),
    ...over.list,
  }
}

/** The `option.trackedLists` value a set of fixtures describes. */
export function trackedOption(fixtures, over = {}) {
  return {
    enabled: true,
    target: 40,
    reviewedThrough: 0,
    lists: fixtures.map(fixture => fixture.entry),
    ...over,
  }
}

const tagLi = (name, kind = 'freeforms') => `<li class="${kind}"><a class="tag" href="/tags/${encodeURIComponent(name)}">${name}</a></li>`

/**
 * A work's blurb as the archive draws it. `work.characters` go in their own
 * `li`s ahead of `work.tags`, which are drawn as freeforms.
 */
export function blurbHtml(work) {
  return `<li id="work_${work.id}" class="work blurb group" role="article">`
    + `<div class="header module"><h4 class="heading">`
    + `<a href="/works/${work.id}">Work ${work.id}</a> by `
    + `<a rel="author" href="/users/${work.author || 'someone'}/pseuds/${work.author || 'someone'}">${work.author || 'someone'}</a>`
    + `</h4><h5 class="fandoms heading">Fandoms: <a class="tag" href="/tags/Fandom/works">Fandom</a></h5>`
    + `<p class="datetime">${work.dateText}</p></div>`
    + `<ul class="tags commas">${(work.characters || []).map(name => tagLi(name, 'characters')).join('')}${(work.tags || []).map(name => tagLi(name)).join('')}</ul>`
    + `<dl class="stats"><dt class="words">Words:</dt><dd class="words">1,000</dd>`
    + `<dt class="chapters">Chapters:</dt><dd class="chapters">1/1</dd>`
    + `${work.kudos === undefined ? '' : `<dt class="kudos">Kudos:</dt><dd class="kudos">${work.kudos}</dd>`}`
    + `${work.hits === undefined ? '' : `<dt class="hits">Hits:</dt><dd class="hits">${work.hits}</dd>`}</dl></li>`
}

function pagination(pages) {
  if (pages <= 1)
    return ''
  const items = Array.from({ length: pages }, (_, i) => `<li><a href="?page=${i + 1}">${i + 1}</a></li>`).join('')
  return `<ol class="pagination actions" role="navigation">${items}<li class="next"><a href="?page=2">Next</a></li></ol>`
}

/**
 * One of the two readings pages. The archive serves both at the same path, told
 * apart by `show=to-read`, and gives both the same subnav — which is where the
 * review's own item goes.
 */
export function readingsPage({ toRead = false, user = 'me' } = {}) {
  const subnav = toRead
    ? `<li><a href="/users/${user}/readings">History</a></li>
       <li><span class="current">Marked for Later</span></li>`
    : `<li><span class="current">History</span></li>
       <li><a href="/users/${user}/readings?show=to-read">Marked for Later</a></li>`
  return `<!doctype html>
<html><head><meta charset="utf-8"><meta name="csrf-token" content="fixture-token"><title>${toRead ? 'Marked for Later' : 'History'}</title></head>
<body class="logged-in">
  <div id="header"><a href="/users/${user}/preferences">Preferences</a></div>
  <div id="main" class="readings-index dashboard region">
    <h2 class="heading">${toRead ? 'Marked for Later' : 'History'}</h2>
    <ul class="navigation actions" role="navigation">
      ${subnav}
      <li><a href="/users/${user}/readings/confirm_clear">Clear Entire History</a></li>
    </ul>
    <ol class="reading work index group"></ol>
  </div>
</body></html>`
}

/** Which fixture a request is for: the tag's name, the search's query, or the path. */
function keyOf(url) {
  return url.searchParams.get('work_search[other_tag_names]')
    ?? url.searchParams.get('work_search[query]')
    ?? url.pathname
}

/** The UTC day an ISO date (`2026-10-13`) names, or null for none. */
export function dayOfIso(iso) {
  return iso ? Math.floor(Date.parse(`${iso}T00:00:00Z`) / MS_PER_DAY) : null
}

/**
 * The list requests {@link archiveRoutes} collected in `fetched`, as what each
 * asked for: which fixture (its key), from which day and through which (null
 * for none) and which page — so a test can count requests per list and day.
 */
export function readsOf(fetched) {
  return fetched.map((path) => {
    const url = new URL(path, 'https://archiveofourown.org')
    return {
      list: keyOf(url),
      from: dayOfIso(url.searchParams.get('work_search[date_from]')),
      to: dayOfIso(url.searchParams.get('work_search[date_to]')),
      page: Number(url.searchParams.get('page') || '1'),
    }
  })
}

/**
 * One listing page, rendered as the kind of page that query would be served
 * from. A fixture marked `signedOut` answers as though nobody were signed in,
 * and one marked `blank` with a page that holds no listing at all.
 */
function listingPage(list, url) {
  if (list.blank)
    return '<!DOCTYPE html><html><head><title>t</title></head><body class="logged-in"><div id="main"><p>Something went wrong.</p></div></body></html>'
  const page = Number(url.searchParams.get('page') || '1')
  const from = dayOfIso(url.searchParams.get('work_search[date_from]'))
  const to = dayOfIso(url.searchParams.get('work_search[date_to]'))
  const scanned = list.layout === 'series'
  const query = scanned ? list.works.slice() : list.works.filter(work => (from === null || work.filed >= from) && (to === null || work.filed <= to))
  if (!scanned)
    query.sort((a, b) => a.filed - b.filed || Number(a.id) - Number(b.id))
  const total = query.length
  const pages = Math.max(1, Math.ceil(total / PER_PAGE))
  const rows = query.slice((page - 1) * PER_PAGE, page * PER_PAGE)
  const blurbs = rows.map(blurbHtml).join('')

  // A search that matches nothing prints neither a count nor a list.
  const found = total
    ? `<h3 class="heading">${total} Found</h3><ol class="work index group">${blurbs}</ol>${pagination(pages)}`
    : `<p>${NO_RESULTS}</p>`
  const main = list.layout === 'series'
    ? `<div id="main" class="series-show region"><h2 class="heading">A Series</h2>`
    + `<ul class="series work index group">${blurbs}</ul>${pagination(pages)}</div>`
    : list.layout === 'search'
      ? `<div id="main" class="works-search region"><h2 class="heading">Search Results</h2><h4 class="heading">You searched for: ${list.key}</h4>${found}</div>`
      : `<div id="main" class="works-index region">`
        + `<h2 class="heading">${total ? `${(page - 1) * PER_PAGE + 1} - ${(page - 1) * PER_PAGE + rows.length} of ${total}` : '0'} Works in <a class="tag" href="/tags/x">X</a></h2>`
        + `<ol class="work index group">${blurbs}</ol>${pagination(pages)}</div>`
  return `<!DOCTYPE html><html><head><title>t</title></head><body class="${list.signedOut ? 'logged-out' : 'logged-in'}">${main}</body></html>`
}

/**
 * A puppeteer request handler over the fixtures: the reader's readings pages,
 * and every tracked list's query. Anything else is a 404, which the fetcher
 * reads as a list that couldn't be loaded.
 *
 * `fetched` collects every list URL asked for, so a test can say what was read
 * and what wasn't. A fixture marked `fail` answers 500 to everything. A list
 * request `refuse(url)` names a wait for, in seconds, is turned away as a
 * rate-limited archive turns it away: a 429, asking for that wait.
 */
export function archiveRoutes({ fixtures, user = 'me', fetched = [], refuse = () => 0 }) {
  const answer = archiveAnswers({ fixtures, user, fetched, refuse })
  return (req) => {
    if (!req.url().startsWith('https://archiveofourown.org/'))
      return void req.abort()
    const { status, body, headers } = answer(new URL(req.url()))
    void req.respond({ status, contentType: 'text/html; charset=utf-8', ...(headers ? { headers } : {}), body })
  }
}

/**
 * The stand-in archive's answers, as `{ status, body, headers? }` for a URL:
 * what {@link archiveRoutes} responds with, for a page that answers its
 * requests some other way (the options page's `stubArchive`).
 */
export function archiveAnswers({ fixtures, user = 'me', fetched = [], refuse = () => 0 }) {
  const lists = Object.fromEntries(fixtures.map(fixture => [fixture.key, fixture]))
  return (url) => {
    if (url.pathname === `/users/${user}/readings`)
      return { status: 200, body: readingsPage({ toRead: url.searchParams.get('show') === 'to-read', user }) }
    // AO3's own "mark for later" action, and the work page whose mark button the
    // menu reads the current state off. The review makes neither request itself,
    // but a reader saving a work from a blurb's menu mid-review makes both.
    if (/^\/works\/\d+\/mark_(?:for_later|as_read)$/.test(url.pathname))
      return { status: 200, body: '<html><body class="logged-in"></body></html>' }
    const work = /^\/works\/(\d+)$/.exec(url.pathname)
    if (work) {
      return {
        status: 200,
        body: `<!DOCTYPE html><html><body class="logged-in"><div id="main"><ul class="work navigation actions">`
          + `<li class="mark"><form class="button_to" action="/works/${work[1]}/mark_for_later" method="post">`
          + `<button type="submit">Mark for Later</button></form></li></ul></div></body></html>`,
      }
    }
    fetched.push(url.pathname + url.search)
    const wait = refuse(url)
    if (wait)
      return { status: 429, headers: { 'retry-after': String(wait) }, body: 'slow down' }
    const list = lists[keyOf(url)]
    if (!list || list.fail)
      return { status: list ? 500 : 404, body: 'no' }
    return { status: 200, body: listingPage(list, url) }
  }
}
