import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import http from 'node:http'
import { dirname, extname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import puppeteer from 'puppeteer-core'

const here = dirname(fileURLToPath(import.meta.url))
export const REPO_ROOT = join(here, '..', '..')
export const DIST = join(REPO_ROOT, 'dist', 'chrome')

const MIME = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.json': 'application/json',
  '.map': 'application/json',
  '.ico': 'image/x-icon',
}

/** Locate an installed Chrome/Chromium. Override with CHROME_PATH. */
export function findChrome() {
  if (process.env.CHROME_PATH && existsSync(process.env.CHROME_PATH))
    return process.env.CHROME_PATH
  const candidates = [
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    `${process.env.LOCALAPPDATA ?? ''}\\Google\\Chrome\\Application\\chrome.exe`,
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/usr/bin/google-chrome',
    '/usr/bin/google-chrome-stable',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
  ]
  return candidates.find(p => p && existsSync(p))
}

/**
 * A browser for a test file: headless Chrome from `chromePath`, with `newPage`,
 * `pages`, `close` and target events as a test uses them.
 *
 * Under the suite's global setup ({@link file://./globalSetup.mjs}) one Chrome
 * serves every file, and this hands back a browser context of its own in it:
 * the file's pages, cookies and storage are apart from every other file's, a
 * page of one file hides none of another's, and closing it closes the file's
 * pages and lets go of the Chrome. On its own, with no shared Chrome to join,
 * a file gets a Chrome of its own.
 *
 * A file whose Chrome has to differ from the shared one gets its own either way:
 * `scrollbars` keeps the scrollbars puppeteer hides, so they take room, for a
 * test of what a scrollbar does to a layout; `args` are switches of the file's
 * own, added to the usual ones.
 */
export async function launch(chromePath, { scrollbars = false, args = [] } = {}) {
  const shared = process.env.AO3E_E2E_BROWSER
  if (shared && !scrollbars && !args.length) {
    const browser = await puppeteer.connect({ browserWSEndpoint: shared })
    const context = await browser.createBrowserContext()
    const close = context.close.bind(context)
    context.close = async () => {
      await close()
      await browser.disconnect()
    }
    return context
  }
  return puppeteer.launch({
    executablePath: chromePath,
    headless: 'new',
    args: ['--no-first-run', '--no-default-browser-check', ...args],
    ...(scrollbars ? { ignoreDefaultArgs: ['--hide-scrollbars'] } : {}),
  })
}

/**
 * What the build reads, relative to the repo root. A change to any of it makes
 * `dist/chrome` stale — the e2e tests drive the *built* bundle, so testing
 * against a stale one silently reports on code that is no longer there.
 */
const BUILD_INPUTS = ['src', 'scripts/builder', 'uno.config.ts', 'package.json']

/**
 * Touched after a successful build; its mtime is what staleness is measured
 * against. A stamp of our own rather than one of the build's outputs, because
 * the builder neither cleans `dist/` nor writes its files in a fixed order —
 * and because it generates into `src/` (the auto-import `.d.ts` files), so any
 * mark made *during* the build would already look older than its own inputs.
 *
 * Kept beside `dist/chrome` rather than inside it: `web-ext build` packages that
 * directory wholesale, and a stray file there would ship.
 */
const BUILD_STAMP = join(REPO_ROOT, 'dist', '.e2e-build-stamp')

/** Held while one process builds, so parallel test files queue instead of racing. */
const BUILD_LOCK = join(REPO_ROOT, 'dist', '.e2e-build-lock')

/** How long to wait for another process's build before giving up. */
const BUILD_TIMEOUT = 10 * 60 * 1000

/**
 * Newest mtime at or under `path`, or 0 if it isn't there. Directories count
 * too: deleting a file leaves no mtime of its own, but bumps its parent's.
 */
function newestMtime(path) {
  const stats = statSync(path, { throwIfNoEntry: false })
  if (!stats)
    return 0
  if (!stats.isDirectory())
    return stats.mtimeMs
  let newest = stats.mtimeMs
  for (const entry of readdirSync(path))
    newest = Math.max(newest, newestMtime(join(path, entry)))
  return newest
}

function isStale() {
  if (!existsSync(join(DIST, 'manifest.json')))
    return true
  const builtAt = statSync(BUILD_STAMP, { throwIfNoEntry: false })?.mtimeMs ?? 0
  return BUILD_INPUTS.some(input => newestMtime(join(REPO_ROOT, input)) > builtAt)
}

/**
 * A synchronous pause, matching `ensureBuilt`'s synchronous callers — they all
 * run before any test in the file does, so waiting here holds up nothing else.
 */
function sleepSync(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms)
}

function build() {
  const res = spawnSync(process.execPath, ['scripts/builder/build.ts', 'build'], {
    cwd: REPO_ROOT,
    env: { ...process.env, BROWSER: 'chrome', NODE_ENV: 'production' },
    stdio: 'inherit',
  })
  if (res.status !== 0)
    throw new Error('Failed to build dist/chrome for e2e test')
  writeFileSync(BUILD_STAMP, `${new Date().toISOString()}\n`)
}

/**
 * Build `dist/chrome` (production, cross-platform) if it's missing or older than
 * the sources it was built from.
 *
 * `node --test a.mjs b.mjs` runs each file in its own process, concurrently, and
 * every one of them calls this — so the build is taken under a lock and the
 * losers wait for it rather than all writing over each other's output. Under
 * the suite's global setup the build is already taken, once, before any file
 * runs, and this has nothing to do.
 */
export function ensureBuilt() {
  if (process.env.AO3E_E2E_BUILT)
    return
  const deadline = Date.now() + BUILD_TIMEOUT
  mkdirSync(dirname(BUILD_LOCK), { recursive: true })

  for (;;) {
    if (!isStale())
      return

    try {
      // Directory creation is atomic across processes: whoever doesn't get
      // EEXIST owns the build.
      mkdirSync(BUILD_LOCK)
    }
    catch (err) {
      if (err.code !== 'EEXIST')
        throw err
      if (Date.now() > deadline)
        throw new Error(`Timed out waiting for another test process to build dist/chrome. If no build is running, remove ${BUILD_LOCK}.`)
      sleepSync(200)
      continue
    }

    try {
      // Re-checked under the lock: the process we queued behind may have just
      // built exactly what we need.
      if (isStale())
        build()
    }
    finally {
      rmSync(BUILD_LOCK, { recursive: true, force: true })
    }
    return
  }
}

/**
 * A page in a window of its own in `browser` (a browser, or the browser context
 * {@link launch} hands a file), where `newPage` would open a tab in front of the
 * last page and hide it. Two pages of one test that both have work to do go in
 * windows: in the background the browser slows a page's timers to one a second,
 * which under load turns a wait of seconds into one of minutes.
 */
export async function openWindow(browser) {
  const context = typeof browser.browser === 'function' ? browser : browser.defaultBrowserContext()
  const pages = await context.pages()
  // A context's first page opens in a window of its own as it is.
  if (!pages.length)
    return context.newPage()
  // Asked through a page's own session: attaching to the browser's target over
  // a shared connection now and then finds no such target.
  const cdp = await pages[0].createCDPSession()
  const { targetId } = await cdp.send('Target.createTarget', {
    url: 'about:blank',
    newWindow: true,
    ...(context.id ? { browserContextId: context.id } : {}),
  })
  await cdp.detach()
  const target = await context.waitForTarget(candidate => candidate._targetId === targetId)
  return target.page()
}

/** Serve one directory over HTTP. Returns { url, close }. */
export async function serveDir(root) {
  const server = http.createServer(async (req, res) => {
    const path = decodeURIComponent(req.url.split('?')[0])
    // Chrome asks for this whether or not the page mentions it, and a 404 for it
    // lands in the console as an error — which would be the only thing standing
    // between a test and "this page logged nothing".
    if (path === '/favicon.ico') {
      res.writeHead(204)
      res.end()
      return
    }
    try {
      const file = join(root, path)
      const body = await readFile(file)
      res.writeHead(200, { 'content-type': MIME[extname(file)] || 'application/octet-stream' })
      res.end(body)
    }
    catch {
      res.writeHead(404)
      res.end('not found')
    }
  })
  await new Promise(r => server.listen(0, r))
  const { port } = server.address()
  return {
    url: `http://localhost:${port}`,
    // `close` alone waits for every keep-alive socket to time out, and Chrome
    // holds its idle ones for minutes — so the sockets go first.
    close: () => new Promise((r) => {
      server.closeAllConnections()
      server.close(r)
    }),
  }
}

/** Serve dist/chrome over HTTP. Returns { url, close }. */
export const serveDist = () => serveDir(DIST)

/**
 * Injected into the page before any extension script runs. Provides an in-memory
 * `browser`/`chrome` mock of the extension API the page uses, and records every
 * `storage` set into window.__writes, and every removal into
 * window.__removals: the keys it took out, and how many sets came before it.
 * A test that empties `__writes` starts the removals over with it.
 *
 * Its storage answers as a browser's does: a value read or written is a copy,
 * `set` reports each key's previous value where it had one, `remove` and
 * `clear` report what they took out, and `getKeys` lists the stored keys,
 * sorted.
 *
 * `seed` is a JSON-serialisable object of initial prefixed storage entries.
 *
 * `window.__lists` reads and changes the stored lists by key, for a script in
 * the page that would otherwise name where they are kept: `read(key)`, `all()`,
 * `write(key, list)`, `remove(key)`, `misses()` for what each list failed
 * to find, and `writes(key, since)` for {@link listWrites}. A change is a write like any other: heard by the page, and by
 * whatever the page's `storage.local` is wrapped in. From here, use
 * {@link storedList} and its neighbours.
 *
 * Also leaves `window.__message(msg)` behind, which delivers `msg` to whatever
 * the page registered with `runtime.onMessage` — standing in for the background
 * half of `api.ts`. `__message({ toast: ['Saved.', { timeout: 0 }] })` is the
 * short way to a real toast.
 */
export function installMock(seed) {
  window.__writes = []
  window.__removals = []
  let noted = 0
  const inStep = () => {
    if (window.__writes.length < noted)
      window.__removals.length = 0
    noted = window.__writes.length
  }
  const copy = value => (value === undefined ? value : JSON.parse(JSON.stringify(value)))
  const store = { ...copy(seed) }
  const listeners = new Set()
  // A write this page never hears about, as a tab the browser froze in the
  // background misses another page's.
  window.__storeQuietly = items => Object.assign(store, copy(items))
  const toArr = k => (k == null ? null : (Array.isArray(k) ? k : (typeof k === 'object' ? Object.keys(k) : [k])))
  const report = (changes, name) => {
    if (Object.keys(changes).length)
      listeners.forEach(l => l(changes, name))
  }
  const take = (keys, name) => {
    const changes = {}
    for (const k of keys) {
      if (k in store) {
        changes[k] = { oldValue: store[k] }
        delete store[k]
      }
    }
    report(changes, name)
    inStep()
    if (Object.keys(changes).length)
      window.__removals.push({ keys: Object.keys(changes), after: noted })
  }
  const area = name => ({
    get: keys => Promise.resolve((() => {
      const out = {}
      const ks = toArr(keys) ?? Object.keys(store)
      for (const k of ks) {
        if (k in store)
          out[k] = copy(store[k])
      }
      if (keys && !Array.isArray(keys) && typeof keys === 'object') {
        for (const k of Object.keys(keys)) {
          if (!(k in out))
            out[k] = keys[k]
        }
      }
      return out
    })()),
    set: (items) => {
      inStep()
      window.__writes.push(copy(items))
      noted++
      const changes = {}
      for (const [k, v] of Object.entries(copy(items))) {
        changes[k] = k in store ? { oldValue: store[k], newValue: copy(v) } : { newValue: copy(v) }
        store[k] = v
      }
      report(changes, name)
      return Promise.resolve()
    },
    remove: (keys) => {
      take(toArr(keys) || [], name)
      return Promise.resolve()
    },
    clear: () => {
      take(Object.keys(store), name)
      return Promise.resolve()
    },
    getKeys: () => Promise.resolve(Object.keys(store).sort()),
  })
  const onChanged = { addListener: l => listeners.add(l), removeListener: l => listeners.delete(l), hasListener: l => listeners.has(l) }
  const storage = { local: area('local'), sync: area('sync'), session: area('session'), managed: area('managed'), onChanged }
  const LIST = 'list.'
  const MISSES = 'listMisses.'
  const held = prefix => Object.keys(store).filter(k => k.startsWith(prefix))
  const under = prefix => Object.fromEntries(held(prefix).map(k => [k.slice(prefix.length), copy(store[k])]))
  window.__lists = {
    all: () => under(LIST),
    read: key => copy(store[LIST + key]) ?? null,
    write: (key, list) => storage.local.set({ [LIST + key]: list }),
    remove: key => storage.local.remove(LIST + key),
    clear: () => storage.local.remove(held(LIST)),
    misses: () => under(MISSES),
    writes: (key, since) => {
      inStep()
      const removedAfter = sets => window.__removals.filter(removal => removal.after === sets && removal.keys.includes(LIST + key)).map(() => null)
      const out = removedAfter(since)
      window.__writes.slice(since).forEach((write, at) => {
        if (LIST + key in write)
          out.push(copy(write[LIST + key]))
        out.push(...removedAfter(since + at + 1))
      })
      return out
    },
  }
  const noop = () => {}
  const deep = () => new Proxy(noop, { get: (_t, p) => (p === 'then' ? undefined : deep()), apply: () => undefined })
  // `api.ts` guards every (de)registration with hasListener, so the event shape
  // has to be complete or the content script throws on its first addListener.
  const msgListeners = new Set()
  const onMessage = {
    addListener: l => msgListeners.add(l),
    removeListener: l => msgListeners.delete(l),
    hasListener: l => msgListeners.has(l),
  }
  window.__message = msg => msgListeners.forEach(l => l(msg, { id: 'mock' }, () => {}))
  const base = {
    storage,
    runtime: { id: 'mock', getURL: p => p, sendMessage: () => Promise.resolve(), connect: () => ({ onMessage: { addListener: noop }, postMessage: noop, onDisconnect: { addListener: noop } }), onMessage, getManifest: () => ({ version: '0.0.0', short_name: 'AO3E' }) },
    i18n: { getMessage: () => '' },
  }
  const chrome = new Proxy(base, { get: (t, p) => (p in t ? t[p] : deep()) })
  window.chrome = chrome
  window.browser = chrome
}

export const sleep = ms => new Promise(r => setTimeout(r, ms))

/**
 * Wait until `check` (which may be async) holds, asking again every 50 ms, or
 * fail naming `what` once `ms` have gone by: for a test to wait on what it is
 * waiting for, such as a write landing, rather than on a guess at how long that
 * takes.
 */
export async function until(what, check, ms = 20000) {
  const deadline = Date.now() + ms
  while (!(await check())) {
    if (Date.now() > deadline)
      assert.fail(`timed out waiting for ${what}`)
    await sleep(50)
  }
}

/**
 * A page script for `evaluateOnNewDocument`: a timer the page sets for exactly
 * one of the delays in `delays` (ms) fires after that delay's value instead.
 * For a wait the page times by one of its constants — an undo window, a
 * prompt's fade, a background's time to answer — that a test would otherwise
 * sit out in full. {@link outlast} sets its timer in the page too, so a test
 * that outlasts the same constant is hurried along with it.
 *
 * The delays are matched exactly, so pass the constants the page uses:
 * `{ [SAVE_BACK_UNDO_TIMEOUT]: 3000 }`. Hurry a wait no further than the test's
 * own steps leave room for: a window of a few seconds is still a window.
 */
export function hurryTimers(delays) {
  const setTimer = window.setTimeout.bind(window)
  window.setTimeout = (handler, delay, ...args) =>
    setTimer(handler, Object.hasOwn(delays, delay) ? delays[delay] : delay, ...args)
}

/**
 * For `evaluateOnNewDocument`: a page clock no two reads of which agree, so two
 * stamps meant to be one stamp can only match by being one.
 */
export function distinctNow() {
  const real = Date.now
  let last = 0
  Date.now = () => (last = Math.max(real(), last + 1))
}

/**
 * How many elements matching `selector` are alive in `page` once garbage is
 * collected, whether or not they are in its document: for a test of what a page
 * lets go of. The handle the count is taken through is released before this
 * returns, so it keeps nothing alive itself; one the test still holds, such as
 * the element `waitForSelector` hands back, keeps that element's whole tree.
 */
export async function liveElements(page, selector) {
  const cdp = await page.createCDPSession()
  const objectGroup = 'live-elements'
  try {
    await cdp.send('HeapProfiler.collectGarbage')
    const { result: proto } = await cdp.send('Runtime.evaluate', { expression: 'Element.prototype', objectGroup })
    const { objects } = await cdp.send('Runtime.queryObjects', { prototypeObjectId: proto.objectId, objectGroup })
    const { result, exceptionDetails } = await cdp.send('Runtime.callFunctionOn', {
      objectId: objects.objectId,
      // The query also turns up the prototypes below Element's (HTMLElement's
      // and the rest), which own their `constructor` and can match nothing.
      functionDeclaration: 'function (selector) { return this.filter(el => !Object.hasOwn(el, "constructor") && el.matches(selector)).length }',
      arguments: [{ value: selector }],
      returnByValue: true,
    })
    if (exceptionDetails)
      throw new Error(`counting live elements failed: ${exceptionDetails.exception?.description ?? exceptionDetails.text}`)
    return result.value
  }
  finally {
    await cdp.send('Runtime.releaseObjectGroup', { objectGroup }).catch(() => {})
    await cdp.detach()
  }
}

/**
 * Let `ms` go by in `page`, timed by the page's own timers: for a wait that
 * has to outlast a delay the page keeps, `ms` being the constant it keeps it
 * by. Timers fire in the order they were set when the later one's delay is no
 * shorter, so a timer the page set before this with the same delay has fired,
 * and done whatever it does at once, by the time this returns.
 */
export function outlast(page, ms) {
  return page.evaluate(delay => new Promise(resolve => setTimeout(resolve, delay)), ms)
}

// ---------------------------------------------------------------------------
// The stored lists. Where the extension keeps them is known here, and to
// `window.__lists` in the page ({@link installMock}), and to no test.
// ---------------------------------------------------------------------------

const LIST_PREFIX = 'list.'
const MISSES_PREFIX = 'listMisses.'

const keyed = (prefix, entries) => Object.fromEntries(Object.entries(entries).map(([key, value]) => [prefix + key, value]))
const unkeyed = (prefix, items) => Object.fromEntries(Object.entries(items ?? {})
  .filter(([stored]) => stored.startsWith(prefix))
  .map(([stored, value]) => [stored.slice(prefix.length), value]))

/**
 * Storage items for stored lists, by key, each as the extension stores it
 * (`{ v, scrapedAt, ids, … }`).
 */
export function seedLists(lists) {
  return keyed(LIST_PREFIX, lists)
}

/** Storage items for what lists failed to find: packed work ids, by list key. */
export function seedMisses(misses) {
  return keyed(MISSES_PREFIX, misses)
}

/**
 * The stored lists among storage items (a seed, a whole store, one write), by
 * key. The lists are the items' own, so a seed's can be edited in place.
 */
export function listsIn(items) {
  return unkeyed(LIST_PREFIX, items)
}

/** What lists failed to find among storage items, by list key. */
export function missesIn(items) {
  return unkeyed(MISSES_PREFIX, items)
}

/** The storage key a write of the list under `key` sets. */
export function listStorageKey(key) {
  return LIST_PREFIX + key
}

/** Whether storage key `storageKey` holds a stored list, or what one failed to find. */
export function holdsLists(storageKey) {
  return storageKey.startsWith(LIST_PREFIX) || storageKey.startsWith(MISSES_PREFIX)
}

/** The list stored under `key` in `page`, or null. */
export function storedList(page, key) {
  return page.evaluate(k => window.__lists.read(k), key)
}

/** Every list stored in `page`, by key. */
export function allStoredLists(page) {
  return page.evaluate(() => window.__lists.all())
}

/** What each list stored in `page` failed to find: packed work ids, by list key. */
export function storedMisses(page) {
  return page.evaluate(() => window.__lists.misses())
}

/** Remove every list stored in `page`, as a write of the page's own. */
export function clearStoredLists(page) {
  return page.evaluate(() => window.__lists.clear())
}

/** Store `list` under `key` in `page`, as a write of the page's own. */
export function storeList(page, key, list) {
  return page.evaluate((k, l) => window.__lists.write(k, l), key, list)
}

/** Remove the list stored under `key` in `page`, as a removal of the page's own. */
export function removeStoredList(page, key) {
  return page.evaluate(k => window.__lists.remove(k), key)
}

/**
 * Each write `page` has made of the list under `key`, oldest first: the list
 * it wrote, or null where it removed the list. `since` leaves out that many
 * of the page's first writes, and the removals made before the last of them.
 */
export function listWrites(page, key, since = 0) {
  return page.evaluate((k, from) => window.__lists.writes(k, from), key, since)
}

/**
 * Storage items for stored search-view lists, as the extension keeps them: each
 * list's work ids ({@link seedLists}), and each work's blurb once, under
 * `blurb.<short id>`.
 *
 * Takes lists in the shape a list used to be stored in — `{ [key]: { scrapedAt,
 * blurbsHtml, descriptor? } }` — because a fixture says best what a list holds
 * by its markup. The blurbs go in unparsed, the way a migrated store has them:
 * the page parses each when it first reads it (and stores what it parsed).
 */
export function storedLists(lists) {
  const items = {}
  const stored = {}
  const index = new Set()
  for (const [key, { scrapedAt, blurbsHtml, descriptor }] of Object.entries(lists)) {
    const ids = []
    for (const html of blurbsHtml) {
      const id = /\bid="work_(\d+)"/.exec(html)?.[1]
      if (!id)
        continue
      const sid = Number(id).toString(36)
      ids.push(sid)
      index.add(Number(id))
      items[`blurb.${sid}`] = { html }
    }
    stored[key] = { v: 3, scrapedAt, ids: ids.join(','), ...(descriptor ? { descriptor } : {}) }
  }
  Object.assign(items, seedLists(stored))
  // The index in its packed form: sorted, base-36 deltas.
  let prev = 0
  items.blurbIndex = [...index].sort((a, b) => a - b).map((n) => {
    const delta = (n - prev).toString(36)
    prev = n
    return delta
  }).join(',')
  return items
}

/** The decimal work ids a stored list holds, in order. */
export function storedListIds(list) {
  return list?.ids ? list.ids.split(',').map(sid => String(Number.parseInt(sid, 36))) : []
}
