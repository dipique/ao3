import { ARCHIVE, keptStore, openTab, visit } from './trackedPages.mjs'

/**
 * Two pages, a listing and a work, for tests that change what is stored and
 * compare the page with a fresh load of it: what a run drew in place must be
 * what a page loaded with the same store draws.
 */

/** Drawn by a unit that reads no option. */
export const TOOLS = '#header .AO3E--tools'
/** Drawn by `HideWorks`, on the work a rule collapses. */
export const COLLAPSED = '#work_2 .AO3E--hide-works--msg'
/** Drawn by `FilterToolbar`. */
export const TOOLBAR = '.AO3E--filter-toolbar'

/** A listing's blurb. */
export function blurb(id, title, tag, author = 'someone') {
  return `<li class="work blurb group" id="work_${id}" role="article">
    <div class="header module">
      <h4 class="heading"><a href="/works/${id}">${title}</a> by <a rel="author" href="/users/${author}/pseuds/${author}">${author}</a></h4>
      <h5 class="fandoms heading"><span class="landmark">Fandoms:</span> <a class="tag" href="/tags/Some%20Fandom/works">Some Fandom</a></h5>
      <ul class="required-tags">
        <li><a class="help symbol question modal" title="Symbols key" href="/help/symbols-key.html"><span class="rating-teen rating" title="Teen And Up Audiences"><span class="text">Teen And Up Audiences</span></span></a></li>
        <li><a class="help symbol question modal" title="Symbols key" href="/help/symbols-key.html"><span class="complete-yes iswip" title="Complete Work"><span class="text">Complete Work</span></span></a></li>
      </ul>
      <p class="datetime">01 Jan 2024</p>
    </div>
    <h6 class="landmark heading">Tags</h6>
    <ul class="tags commas">
      <li class="warnings"><strong><a class="tag" href="/tags/No%20Archive%20Warnings%20Apply/works">No Archive Warnings Apply</a></strong></li>
      <li class="freeforms"><a class="tag" href="/tags/${encodeURIComponent(tag)}/works">${tag}</a></li>
    </ul>
    <blockquote class="userstuff summary"><p>A summary of ${title}.</p></blockquote>
    <dl class="stats">
      <dt class="language">Language:</dt><dd class="language">English</dd>
      <dt class="words">Words:</dt><dd class="words">12,345</dd>
      <dt class="chapters">Chapters:</dt><dd class="chapters">3/3</dd>
      <dt class="kudos">Kudos:</dt><dd class="kudos">150</dd>
      <dt class="hits">Hits:</dt><dd class="hits">3,000</dd>
    </dl>
  </li>`
}

export const LISTING_URL = `${ARCHIVE}/tags/Some%20Fandom/works`
export const LISTING = `<!doctype html><html><head><meta charset="utf-8"><title>Works in Some Fandom</title></head>
<body class="logged-in">
  <div id="header"><ul class="primary navigation"><li class="dropdown"></li></ul></div>
  <div id="main" class="works-index region">
    <h2 class="heading">1 - 3 of 3 Works in <a class="tag" href="/tags/Some%20Fandom">Some Fandom</a></h2>
    <ol class="work index group">
      ${blurb(1, 'First', 'Fluff')}
      ${blurb(2, 'Second', 'Angst', 'kept')}
      ${blurb(3, 'Third', 'Hurt/Comfort')}
    </ol>
  </div>
</body></html>`

export const WORK_URL = `${ARCHIVE}/works/1`
export const WORK = `<!doctype html><html><head><meta charset="utf-8"><title>First - someone - Some Fandom</title></head>
<body class="logged-in">
  <div id="header"><ul class="primary navigation"><li class="dropdown"></li></ul></div>
  <div id="main" class="works-show region">
    <ul class="work navigation actions"><li class="chapter entire"><a href="/works/1?view_full_work=true">Entire Work</a></li></ul>
    <div class="wrapper">
      <dl class="work meta group">
        <dt class="freeform tags">Additional Tags:</dt>
        <dd class="freeform tags"><ul class="commas"><li><a class="tag" href="/tags/Fluff/works">Fluff</a></li></ul></dd>
        <dt class="stats">Stats:</dt>
        <dd class="stats"><dl class="stats">
          <dt class="published">Published:</dt><dd class="published">2024-01-01</dd>
          <dt class="words">Words:</dt><dd class="words">12,345</dd>
          <dt class="chapters">Chapters:</dt><dd class="chapters">3/3</dd>
          <dt class="kudos">Kudos:</dt><dd class="kudos">150</dd>
          <dt class="hits">Hits:</dt><dd class="hits">3,000</dd>
        </dl></dd>
      </dl>
    </div>
    <div id="workskin">
      <div class="preface group">
        <h2 class="title heading">First</h2>
        <h3 class="byline heading"><a rel="author" href="/users/someone/pseuds/someone">someone</a></h3>
        <div class="summary module"><blockquote class="userstuff"><p>A summary of First.</p></blockquote></div>
      </div>
      <div id="chapters">
        <div class="chapter" id="chapter-1">
          <div class="chapter preface group"><h3 class="title">Chapter 1</h3></div>
          <div class="userstuff module" role="article"><p>Once upon a time there was a work with words in it.</p></div>
        </div>
      </div>
    </div>
  </div>
</body></html>`

export const PAGES = { listing: { url: LISTING_URL, html: LISTING }, work: { url: WORK_URL, html: WORK } }

export function route(url) {
  if (url.pathname === '/tags/Some%20Fandom/works')
    return LISTING
  if (url.pathname === '/works/1')
    return WORK
  return null
}

/**
 * A page script: the page's clock stands still at `at`, so what is drawn from
 * the time of day (the stats' "finish reading at") reads the same on every run.
 * It moves only when {@link tickClock} moves it.
 */
export function stopClock(at) {
  const RealDate = Date
  window.__ao3eNow = at
  window.Date = class extends RealDate {
    constructor(...args) {
      super(...(args.length ? args : [window.__ao3eNow]))
    }

    static now() {
      return window.__ao3eNow
    }
  }
}

/** Move `tab`'s stopped clock ({@link stopClock}) on by `ms`. */
export function tickClock(tab, ms) {
  return tab.evaluate(by => void (window.__ao3eNow += by), ms)
}

/**
 * The page as drawn, extension and all. Class names are put in order: a unit
 * re-run alone takes its class off a node and puts it back after the classes
 * of the units that weren't, which changes nothing that is drawn. The toasts
 * (each host holds its own in a shadow root) are left out: a gesture shows
 * them, and no run draws them.
 */
export function drawn(tab) {
  return tab.evaluate(() => {
    const body = document.body.cloneNode(true)
    const live = [...document.body.children]
    for (const [i, el] of [...body.children].entries()) {
      if (live[i]?.shadowRoot)
        el.remove()
    }
    for (const el of body.querySelectorAll('[class]'))
      el.setAttribute('class', [...el.classList].sort().join(' '))
    return body.outerHTML
  })
}

/** Tag the node `selector` finds, to tell later whether it is still the same node. */
export function tag(tab, selector) {
  return tab.$eval(selector, (el) => {
    el.__ao3eSame = true
  })
}

export function stillTagged(tab, selector) {
  return tab.evaluate(sel => document.querySelector(sel)?.__ao3eSame === true, selector)
}

export function writeOption(tab, key, value) {
  return tab.evaluate((k, v) => window.browser.storage.local.set({ [`option.${k}`]: v }), key, value)
}

/** Open `page` of {@link PAGES} in a new tab of `browser`, on `seed`, with the page's clock stopped. */
export async function loadPage(browser, page, seed) {
  const tab = await openTab(browser, { seed, route })
  await tab.evaluateOnNewDocument(stopClock, Date.UTC(2026, 0, 5, 10))
  await visit(tab, PAGES[page].url)
  return tab
}

/** `page` as a fresh load of it with what `tab` has stored draws it. */
export async function drawnFresh(browser, tab, page) {
  const fresh = await loadPage(browser, page, await keptStore(tab))
  try {
    return await drawn(fresh)
  }
  finally {
    await fresh.close()
    await tab.bringToFront()
  }
}
