/**
 * AO3, the reader's open AO3 tabs and the reader's Stop, stubbed under a module
 * bundled into a blank page ({@link file://./helpers.mjs}): for the modules
 * that ask AO3 to take works off Marked for Later.
 */

/**
 * Everything the module reaches that isn't storage, installed in the page after
 * {@link installMock} and before the bundle.
 *
 * `archive` is what AO3 answers a mark request with — `'ok'`, a status, a
 * `{ status, retryAfter }` for a refusal that says how long to wait, or
 * `'network'` for a request that never gets an answer at all — and `token` the
 * same for the token it hands out first. `queue` and `tokenQueue` are answers
 * given first, one per request, before those take over. `reachable` is whether
 * AO3 answers anything at all, which is what a `HEAD` asks. `tabs` is the
 * reader's open AO3 tabs and what each would say if asked: an answer, its
 * `answers` one per message before that, or `'silent'` for a tab with no
 * content script under it.
 *
 * Each request is noted with the time on the pacing's clock, and with every
 * storage key written before it went out. `duringMark` is storage something
 * else writes while the first mark request is out, such as a scrape landing,
 * and `stopOnMark` the mark request, counting from one, during which the
 * reader presses Stop.
 */
export function installArchive() {
  const state = { fetches: [], sent: [], sentAt: [], archive: 'ok', token: 'ok', queue: [], tokenQueue: [], reachable: true, tabs: [], duringMark: null, stopOnMark: 0, marks: 0 }
  window.__archive = state

  const answer = (outcome, body = '') => {
    if (outcome === 'network')
      throw new TypeError('Failed to fetch')
    if (outcome === 'ok')
      return new Response(body, { status: 200, headers: { 'content-type': 'application/json' } })
    const { status, retryAfter } = typeof outcome === 'number' ? { status: outcome } : outcome
    return new Response('', { status, headers: retryAfter ? { 'Retry-After': retryAfter } : {} })
  }

  window.fetch = async (url, init = {}) => {
    const href = String(url)
    state.fetches.push({
      url: href,
      method: init.method ?? 'GET',
      body: String(init.body ?? ''),
      at: window.__now,
      written: window.__writes.flatMap(Object.keys),
    })
    if (init.method === 'HEAD') {
      if (!state.reachable)
        throw new TypeError('Failed to fetch')
      return new Response(null, { status: 200 })
    }
    if (href.includes('token_dispenser'))
      return answer(state.tokenQueue.length ? state.tokenQueue.shift() : state.token, '{"token":"a-token"}')
    if (state.duringMark) {
      await window.browser.storage.local.set(state.duringMark)
      state.duringMark = null
    }
    if (++state.marks === state.stopOnMark)
      window.__stop.abort()
    return answer(state.queue.length ? state.queue.shift() : state.archive)
  }

  const tabs = {
    query: async () => state.tabs.map(tab => ({ id: tab.id, discarded: false })),
    sendMessage: async (tabId, message) => {
      state.sent.push({ tabId, message })
      state.sentAt.push(window.__now)
      const tab = state.tabs.find(entry => entry.id === tabId)
      const said = tab?.answers?.length ? tab.answers.shift() : tab?.answer
      if (!tab || said === 'silent')
        throw new Error('Could not establish connection. Receiving end does not exist.')
      return said
    },
  }

  // Layered over the mock rather than folded into it: `browser.tabs` is the one
  // API this module needs that no other test in the rig does.
  const patched = new Proxy(window.browser, {
    get: (target, prop) => (prop === 'tabs' ? tabs : target[prop]),
  })
  window.browser = patched
  window.chrome = patched
}
