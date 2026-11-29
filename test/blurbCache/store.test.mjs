import assert from 'node:assert/strict'
import { after, before, describe, test } from 'node:test'

import { ORPHAN_GRACE_MS, PARSE_VERSION } from '../../src/common/blurbRecord.ts'
import { installMock } from '../e2e/helpers.mjs'
import { loadModuleInPage, skipWithoutChrome } from '../siteExport/helpers.mjs'

/**
 * The shared blurb store, driven the way the search view drives it: lists
 * written and read through the snapshot functions, over a `storage.local` mock,
 * in a real DOM. What the pure half decides is tested next door
 * (`blurbRecord.test.mjs`); this is what ends up in storage, and whether what
 * comes back out of it is the work a live page would have parsed.
 */

const skip = skipWithoutChrome

const DESCRIPTOR = { sourceId: 'tag-works', label: 'Tag', listUrl: 'https://archiveofourown.org/tags/x/works' }
const HOUR = 60 * 60 * 1000

describe('searchView/blurbStore', { skip }, () => {
  let page
  let close

  before(async () => {
    ({ page, close } = await loadModuleInPage('test/blurbCache/storeEntry.ts', 'Store', {
      prepare: blank => blank.evaluate(installMock, {}),
    }))
    // Fixtures and helpers, defined once in the page. The parsers read absolute
    // hrefs, which a blurb's relative links only have with an archive base.
    await page.evaluate(() => {
      const base = document.createElement('base')
      base.href = 'https://archiveofourown.org/'
      document.head.append(base)
      window.blurb = (id, { title = `Work ${id}`, reading = false, words = '3,169', updated = 1506789279, anonymous = false } = {}) => `
<li id="work_${id}" class="${reading ? 'reading ' : ''}${anonymous ? 'anonymous ' : ''}work blurb group work-${id}${anonymous ? '' : ' user-35341'}" role="article">
  <div class="${anonymous ? 'anonymous ' : ''}header module">
    <!-- updated_at=${updated} -->
    <h4 class="heading"><a href="/works/${id}">${title}</a> by ${anonymous ? '<!-- do not cache -->\n      Anonymous' : '<a rel="author" href="/users/Alsike/pseuds/Alsike">Alsike</a>'}</h4>
    <h5 class="fandoms heading"><span class="landmark">Fandoms:</span> <a class="tag" href="/tags/Criminal%20Minds/works">Criminal Minds</a></h5>
    <ul class="required-tags">
      <li><a class="help symbol question modal" href="/help/symbols_key"><span class="rating-teen rating" title="Teen And Up Audiences"><span class="text">Teen And Up Audiences</span></span></a></li>
      <li><a class="help symbol question modal" href="/help/symbols_key"><span class="category-femslash category" title="F/F"><span class="text">F/F</span></span></a></li>
    </ul>
    <p class="datetime">19 Jun 2012</p>
  </div>
  <h6 class="landmark heading">Tags</h6>
  <ul class="tags commas">
    <li class='warnings'><strong><a class="tag" href="/tags/No%20Archive%20Warnings%20Apply/works">No Archive Warnings Apply</a></strong></li>
    <li class='characters'><a class="tag" href="/tags/Emily%20Prentiss/works">Emily Prentiss</a></li>
    <li class='freeforms'><a class="tag" href="/tags/Fluff/works">Fluff</a></li>
  </ul>
  <blockquote class="userstuff summary"><p>A summary.</p></blockquote>
  <ul class="series"><li>Part <strong>5</strong> of <a href="/series/21276">Danny Zuko</a></li></ul>
  <dl class="stats">
    <dt class="language">Language:</dt><dd class="language" lang="en">English</dd>
    <dt class="words">Words:</dt><dd class="words">${words}</dd>
    <dt class="chapters">Chapters:</dt><dd class="chapters">1/1</dd>
    <dt class="kudos">Kudos:</dt><dd class="kudos"><a href="/works/${id}#kudos">86</a></dd>
  </dl>
  ${reading
    ? `<div class="user module group">
    <h4 class="viewed heading"><span>Last visited:</span> 27 Jun 2026 (Marked for Later.)</h4>
    <ul class="actions"><li><form class="ajax-remove" action="/users/me/readings/1" method="post"><input type="hidden" name="authenticity_token" value="SECRET" /><input type="submit" value="Delete from History" /></form></li></ul>
  </div>`
    : ''}
</li>`
      /** A live Work, the way a scrape makes one. */
      window.scraped = (id, opts = {}) => {
        const template = document.createElement('template')
        template.innerHTML = window.blurb(id, opts).trim()
        const li = document.adoptNode(template.content.firstElementChild)
        const work = window.Store.parseWork(li, 0)
        work.seenAt = opts.seenAt ?? Date.now()
        if (opts.src)
          work.src = opts.src
        return work
      }
      window.store = async () => window.browser.storage.local.get(null)
      window.reset = async (seed = {}) => {
        await window.browser.storage.local.clear()
        await window.browser.storage.local.set(seed)
        window.__writes.length = 0
      }
    })
  }, { timeout: 120000 })

  after(async () => close?.())

  test('a list keeps ids; each blurb is stored once, under its work', async () => {
    const result = await page.evaluate(async (descriptor) => {
      const { writeSnapshot, toShortId } = window.Store
      await window.reset()
      await writeSnapshot('a', [window.scraped('7134741'), window.scraped('12')], descriptor)
      await writeSnapshot('b', [window.scraped('12')], descriptor)
      const all = await window.store()
      return { keys: Object.keys(all).sort(), lists: all['cache.searchLists'], sid: toShortId('7134741') }
    }, DESCRIPTOR)

    assert.equal(result.sid, '48x79')
    assert.deepEqual(result.keys, ['blurb.48x79', 'blurb.c', 'blurbData.48x79', 'blurbData.c', 'blurbIndex', 'cache.searchLists'])
    assert.equal(result.lists.a.ids, '48x79,c')
    assert.equal(result.lists.b.ids, 'c')
    assert.equal(result.lists.a.v, 3)
    assert.deepEqual(result.lists.a.descriptor, DESCRIPTOR)
  })

  test('what tag consolidation and scoring add to a work is never stored', async () => {
    const result = await page.evaluate(async (descriptor) => {
      const { writeSnapshot, toShortId } = window.Store
      await window.reset()
      const work = window.scraped('31')
      work.tagView = { fandoms: ['Criminal Minds'], warnings: [], relationships: [], characters: [], freeforms: ['Blood'] }
      work.score = 3
      const fluff = work.el.querySelector('li.freeforms')
      fluff.classList.add('AO3E--hidden-filter')
      const emily = work.el.querySelector('li.characters a.tag')
      emily.setAttribute('data-ao3e-hover-original', '')
      emily.setAttribute('title', 'Original tag(s): Emily')
      fluff.insertAdjacentHTML('afterend', '<li class="freeforms AO3E"><a class="tag" href="/tags/Blood/works">Blood</a></li>')
      await writeSnapshot('a', [work], descriptor)
      const all = await window.store()
      const sid = toShortId('31')
      return { data: all[`blurbData.${sid}`], html: all[`blurb.${sid}`].html }
    }, DESCRIPTOR)

    assert.equal('tagView' in result.data.work, false)
    assert.equal('score' in result.data.work, false)
    assert.deepEqual(result.data.work.freeforms, ['Fluff'])
    assert.deepEqual(result.data.blurb.tags.map(tag => tag.name), ['Teen And Up Audiences', 'F/F', 'Criminal Minds', 'No Archive Warnings Apply', 'Emily Prentiss', 'Fluff'])
    assert.ok(!result.html.includes('Blood') && !result.html.includes('AO3E') && !result.html.includes('Original tag'))
  })

  test('a readings blurb: the block stays with its list, the token goes altogether', async () => {
    const result = await page.evaluate(async (descriptor) => {
      const { writeSnapshot, readSnapshot } = window.Store
      await window.reset()
      await writeSnapshot('read', [window.scraped('5', { reading: true })], descriptor)
      await writeSnapshot('tag', [window.scraped('5')], descriptor)
      const all = await window.store()
      const read = await readSnapshot('read')
      const tag = await readSnapshot('tag')
      return {
        stored: JSON.stringify(all),
        html: all['blurb.5'].html,
        ctx: all['cache.searchLists'].read.ctx,
        tagCtx: all['cache.searchLists'].tag.ctx,
        readViewed: !!read.works[0].el.querySelector('h4.viewed'),
        tagViewed: !!tag.works[0].el.querySelector('h4.viewed'),
      }
    }, DESCRIPTOR)

    assert.ok(!result.stored.includes('SECRET'), 'no session token anywhere in storage')
    assert.ok(!result.html.includes('user module group'), 'the shared blurb has no readings block')
    assert.ok(!result.html.includes('reading work'), 'nor the readings class')
    assert.match(result.ctx['5'], /Marked for Later/)
    assert.equal(result.tagCtx, undefined)
    assert.ok(result.readViewed, 'the read list still draws "Last visited"')
    assert.ok(!result.tagViewed, 'and a tag search sharing the blurb does not')
  })

  test('a stored work comes back parsed, without a node until one is asked for, and equal to a live parse', async () => {
    const result = await page.evaluate(async (descriptor) => {
      const { writeSnapshot, readSnapshot, hasNode, parseWork, getBlurb } = window.Store
      await window.reset()
      await writeSnapshot('a', [window.scraped('1', { title: 'One' }), window.scraped('2', { title: 'Two' })], descriptor)
      const snapshot = await readSnapshot('a')
      const [first, second] = snapshot.works
      const before = [hasNode(first), hasNode(second)]
      const node = first.el
      const live = parseWork(node, 0)
      const strip = ({ el, markedOrder, seenAt, src, blurb, ...rest }) => rest
      return {
        before,
        after: [hasNode(first), hasNode(second)],
        titles: snapshot.works.map(work => work.title),
        orders: snapshot.works.map(work => work.markedOrder),
        missing: snapshot.missing,
        // Through JSON, the way storage sees them: an absent pseud is absent either way.
        work: JSON.parse(JSON.stringify(strip(first))),
        live: JSON.parse(JSON.stringify(strip(live))),
        blurb: JSON.parse(JSON.stringify(first.blurb)),
        liveBlurb: JSON.parse(JSON.stringify(getBlurb(node))),
      }
    }, DESCRIPTOR)

    assert.deepEqual(result.before, [false, false])
    assert.deepEqual(result.after, [true, false], 'only the node asked for was built')
    assert.deepEqual(result.titles, ['One', 'Two'])
    assert.deepEqual(result.orders, [0, 1])
    assert.equal(result.missing, 0)
    assert.deepEqual(result.work, result.live, 'the stored parse is the live parse')
    assert.deepEqual(result.blurb, result.liveBlurb, 'and so is the stored blurb')
  })

  test('an anonymous work is stored as one, and a record from before anonymity was read is read again', async () => {
    const result = await page.evaluate(async (descriptor) => {
      const { writeSnapshot, readSnapshot, toShortId } = window.Store
      await window.reset()
      await writeSnapshot('a', [window.scraped('31', { anonymous: true }), window.scraped('32')], descriptor)
      const key = `blurbData.${toShortId('31')}`
      const written = (await window.browser.storage.local.get(key))[key]
      const fresh = (await readSnapshot('a')).works.map(work => work.blurb.anonymous ?? false)

      // The same record as parse version 2 wrote it, which knew nothing of anonymity.
      const { anonymous: _, ...olderBlurb } = written.blurb
      await window.browser.storage.local.set({ [key]: { ...written, pv: 2, blurb: olderBlurb } })
      const reread = (await readSnapshot('a')).works[0].blurb.anonymous ?? false
      // The write-back is fired and not awaited.
      let rewritten
      for (let i = 0; i < 50; i++) {
        rewritten = (await window.browser.storage.local.get(key))[key]
        if (rewritten.pv !== 2)
          break
        await new Promise(r => setTimeout(r, 20))
      }
      return { written: written.blurb.anonymous ?? false, authors: written.work.authors, fresh, reread, rewritten: rewritten.blurb.anonymous ?? false }
    }, DESCRIPTOR)

    assert.equal(result.written, true, 'the stored blurb says the work is anonymous')
    assert.deepEqual(result.authors, [], 'and names no author')
    assert.deepEqual(result.fresh, [true, false], 'read back, only the anonymous work is one')
    assert.equal(result.reread, true, 'an older record is parsed again from its markup')
    assert.equal(result.rewritten, true, 'and written back the way it now reads')
  })

  test('re-storing a list of stored works, or taking one off, writes the list and nothing else', async () => {
    const writes = await page.evaluate(async (descriptor) => {
      const { writeSnapshot, readSnapshot, takeFromSnapshot } = window.Store
      await window.reset()
      await writeSnapshot('a', [window.scraped('1'), window.scraped('2'), window.scraped('3')], descriptor)
      const { works } = await readSnapshot('a')
      window.__writes.length = 0
      await writeSnapshot('a', works.slice(1), descriptor)
      await takeFromSnapshot('a', ['2'])
      return window.__writes.map(write => Object.keys(write))
    }, DESCRIPTOR)

    assert.deepEqual(writes, [['cache.searchLists'], ['cache.searchLists']])
  })

  test('taking a work off a list keeps the read it is and every other work it names; off nothing, nothing is written', async () => {
    const result = await page.evaluate(async ({ descriptor, HOUR }) => {
      const { writeSnapshot, readSnapshot, takeFromSnapshot } = window.Store
      const old = Date.now() - HOUR
      await window.reset()
      await writeSnapshot('a', [window.scraped('1'), window.scraped('2'), window.scraped('3')], descriptor)
      const lists = (await window.store())['cache.searchLists']
      lists.a.scrapedAt = old
      await window.browser.storage.local.set({ 'cache.searchLists': lists })
      await window.browser.storage.local.remove(['blurb.3', 'blurbData.3'])
      await takeFromSnapshot('a', ['1'])
      const list = (await window.store())['cache.searchLists'].a
      const snapshot = await readSnapshot('a')
      window.__writes.length = 0
      await takeFromSnapshot('b', ['2'])
      return { old, list, ids: snapshot.works.map(work => work.workId), missing: snapshot.missing, writes: window.__writes.length }
    }, { descriptor: DESCRIPTOR, HOUR })

    assert.equal(result.list.scrapedAt, result.old, 'no read moved it')
    assert.deepEqual(result.list.descriptor, DESCRIPTOR)
    assert.deepEqual(result.ids, ['2'])
    assert.equal(result.missing, 1, 'the work whose blurb has gone is still named')
    assert.equal(result.writes, 0)
  })

  test('a newer copy of a blurb replaces the stored one; an older copy, or an unchanged one, does not', async () => {
    const result = await page.evaluate(async (descriptor) => {
      const { writeSnapshot, readSnapshot } = window.Store
      const now = Date.now()
      await window.reset()
      await writeSnapshot('a', [window.scraped('1', { words: '100', seenAt: now })], descriptor)
      await writeSnapshot('b', [window.scraped('1', { words: '50', seenAt: now - 1000 })], descriptor)
      const afterOlder = (await readSnapshot('a')).works[0].words
      window.__writes.length = 0
      await writeSnapshot('b', [window.scraped('1', { words: '100', seenAt: now + 1000 })], descriptor)
      const unchangedWrites = window.__writes.map(write => Object.keys(write))
      await writeSnapshot('b', [window.scraped('1', { words: '200', seenAt: now + 2000 })], descriptor)
      const afterNewer = (await readSnapshot('a')).works[0].words
      return { afterOlder, unchangedWrites, afterNewer }
    }, DESCRIPTOR)

    assert.equal(result.afterOlder, 100, 'a scrape that started earlier does not win')
    assert.deepEqual(result.unchangedWrites, [['cache.searchLists']], 'an identical blurb is not rewritten')
    assert.equal(result.afterNewer, 200, 'and list a sees what list b brought')
  })

  test('a work-page reconstruction does not replace a listing blurb that knows as much', async () => {
    const words = await page.evaluate(async (descriptor) => {
      const { writeSnapshot, readSnapshot } = window.Store
      const now = Date.now()
      await window.reset()
      await writeSnapshot('a', [window.scraped('1', { title: 'Listing', seenAt: now })], descriptor)
      await writeSnapshot('b', [window.scraped('1', { title: 'Page', seenAt: now + 1000, src: 'workPage' })], descriptor)
      return (await readSnapshot('a')).works[0].title
    }, DESCRIPTOR)
    assert.equal(words, 'Listing')
  })

  test('a migrated, unparsed record is parsed on read and written back', async () => {
    const result = await page.evaluate(async () => {
      const { readSnapshot } = window.Store
      const html = window.blurb('9', { title: 'Migrated' }).trim()
      await window.reset({
        'blurb.9': { html },
        'blurbData.9': { pv: 0, seenAt: 5, src: 'listing', hash: 'x', size: html.length },
        'cache.searchLists': { a: { v: 3, scrapedAt: 5, ids: '9' } },
      })
      const snapshot = await readSnapshot('a')
      // The write-back is fired and not awaited.
      for (let i = 0; i < 50 && !(await window.browser.storage.local.get('blurbData.9'))['blurbData.9'].work; i++)
        await new Promise(r => setTimeout(r, 20))
      const data = (await window.browser.storage.local.get('blurbData.9'))['blurbData.9']
      return { title: snapshot.works[0].title, pv: data.pv, storedTitle: data.work?.title }
    })
    assert.equal(result.title, 'Migrated')
    assert.equal(result.pv, PARSE_VERSION)
    assert.equal(result.storedTitle, 'Migrated')
  })

  test('ids with no stored blurb are left out, and counted', async () => {
    const result = await page.evaluate(async (descriptor) => {
      const { writeSnapshot, readSnapshot, listSnapshots } = window.Store
      await window.reset()
      await writeSnapshot('a', [window.scraped('1'), window.scraped('2')], descriptor)
      await window.browser.storage.local.remove(['blurb.2', 'blurbData.2'])
      const snapshot = await readSnapshot('a')
      const [summary] = await listSnapshots()
      return { count: snapshot.works.length, missing: snapshot.missing, summary }
    }, DESCRIPTOR)
    assert.equal(result.count, 1)
    assert.equal(result.missing, 1)
    assert.equal(result.summary.count, 2)
    assert.equal(result.summary.unstored, 0, 'the index still claims it — the discard reconciles that')
  })

  test('the old layout is still readable, and a write moves the list out of it', async () => {
    const result = await page.evaluate(async (descriptor) => {
      const { readSnapshot, writeSnapshot, snapshotWorkIds } = window.Store
      await window.reset({
        'cache.searchSnapshots': {
          old: { version: 2, scrapedAt: 1, descriptor, blurbsHtml: [window.blurb('3').trim(), window.blurb('4').trim()] },
          other: { version: 2, scrapedAt: 1, blurbsHtml: [window.blurb('8').trim()] },
        },
      })
      const legacy = await readSnapshot('old')
      const ids = [...await snapshotWorkIds()].sort()
      await writeSnapshot('old', legacy.works, descriptor)
      const all = await window.store()
      return { titles: legacy.works.map(work => work.title), ids, left: Object.keys(all['cache.searchSnapshots']), list: all['cache.searchLists'].old.ids }
    }, DESCRIPTOR)
    assert.deepEqual(result.titles, ['Work 3', 'Work 4'])
    assert.deepEqual(result.ids, ['3', '4', '8'])
    assert.deepEqual(result.left, ['other'])
    assert.equal(result.list, '3,4')
  })

  test('orphans: counted by index, spared within the grace period, discarded with strays, index reconciled', async () => {
    const result = await page.evaluate(async ({ descriptor, HOUR }) => {
      const { writeSnapshot, blurbOrphans, discardOrphanedBlurbs, snapshotWorkIds, readBlurbIndex } = window.Store
      const old = Date.now() - HOUR
      await window.reset()
      await writeSnapshot('a', [window.scraped('1', { seenAt: old }), window.scraped('2', { seenAt: old }), window.scraped('3')], descriptor)
      // 2 (old) and 3 (just seen) leave the list; a stray key nobody indexed turns up.
      await writeSnapshot('a', [window.scraped('1', { seenAt: old })], descriptor)
      await window.browser.storage.local.set({ 'blurb.zz': { html: '<li id="work_1295"></li>' } })
      const listed = await snapshotWorkIds()
      const counted = await blurbOrphans(listed)
      const discarded = await discardOrphanedBlurbs(listed)
      const keys = Object.keys(await window.store()).filter(key => key.startsWith('blurb')).sort()
      return { counted: counted.ids, discarded: discarded.ids.sort(), keys, index: [...await readBlurbIndex()].sort() }
    }, { descriptor: DESCRIPTOR, HOUR })

    assert.deepEqual(result.counted, ['2'], 'by the index: 3 is still in its grace period')
    assert.deepEqual(result.discarded, ['1295', '2'], 'the stray goes too')
    assert.deepEqual(result.keys, ['blurb.1', 'blurb.3', 'blurbData.1', 'blurbData.3', 'blurbIndex'])
    assert.deepEqual(result.index, ['1', '3'])
  })

  test('automatic pruning is off by default, and when on spares what another list holds', async () => {
    const result = await page.evaluate(async ({ descriptor, HOUR }) => {
      const { writeSnapshot, deleteSnapshot } = window.Store
      const old = Date.now() - HOUR
      const blurbKeys = async () => Object.keys(await window.store()).filter(key => key.startsWith('blurb.')).sort()

      await window.reset()
      await writeSnapshot('a', [window.scraped('1', { seenAt: old }), window.scraped('2', { seenAt: old })], descriptor)
      await writeSnapshot('a', [window.scraped('1', { seenAt: old })], descriptor)
      const off = await blurbKeys()

      await window.reset({ 'option.pruneOrphanedBlurbs': true })
      await writeSnapshot('a', [window.scraped('1', { seenAt: old }), window.scraped('2', { seenAt: old }), window.scraped('3', { seenAt: old })], descriptor)
      await writeSnapshot('b', [window.scraped('3', { seenAt: old })], descriptor)
      await writeSnapshot('a', [window.scraped('1', { seenAt: old })], descriptor)
      const dropped = await blurbKeys()
      await deleteSnapshot('b')
      const deleted = await blurbKeys()
      return { off, dropped, deleted }
    }, { descriptor: DESCRIPTOR, HOUR })

    assert.deepEqual(result.off, ['blurb.1', 'blurb.2'], 'left for the discard button')
    assert.deepEqual(result.dropped, ['blurb.1', 'blurb.3'], '2 went; 3 is on list b')
    assert.deepEqual(result.deleted, ['blurb.1'], 'and goes with list b')
  })

  test('a detached list comes out whole, with what it missed, pruning nothing; restored, the store is as it was', async () => {
    const result = await page.evaluate(async ({ descriptor, HOUR }) => {
      const { writeSnapshot, writeMisses, detachSnapshot, restoreSnapshot } = window.Store
      const old = Date.now() - HOUR
      await window.reset({ 'option.pruneOrphanedBlurbs': true })
      await writeSnapshot('a', [window.scraped('1', { seenAt: old }), window.scraped('2', { seenAt: old })], descriptor)
      await writeSnapshot('b', [window.scraped('2', { seenAt: old })], descriptor)
      await writeMisses('a', ['9'])
      await writeMisses('b', ['8'])
      const before = await window.store()
      const detached = await detachSnapshot('a')
      const gone = await window.store()
      const restored = await restoreSnapshot(detached)
      const back = await window.store()
      return { before, detached, gone, restored, back, nothing: await detachSnapshot('never-stored') }
    }, { descriptor: DESCRIPTOR, HOUR })

    assert.deepEqual(result.detached, { key: 'a', list: result.before['cache.searchLists'].a, misses: result.before['cache.searchMisses'].a })
    assert.deepEqual(Object.keys(result.gone['cache.searchLists']), ['b'])
    assert.deepEqual(result.gone['cache.searchMisses'], { b: result.before['cache.searchMisses'].b })
    assert.ok('blurb.1' in result.gone, 'its blurbs stay, though nothing else holds one of them and pruning is on')
    assert.equal(result.restored, true)
    assert.deepEqual(result.back, result.before, 'byte for byte')
    assert.equal(result.nothing, null)
  })

  test('letting a detached list go prunes what it stranded, as deleting it would', async () => {
    const result = await page.evaluate(async ({ descriptor, HOUR }) => {
      const { writeSnapshot, detachSnapshot, pruneDetached } = window.Store
      const old = Date.now() - HOUR
      const blurbKeys = async () => Object.keys(await window.store()).filter(key => key.startsWith('blurb.')).sort()
      const run = async (prune) => {
        await window.reset({ 'option.pruneOrphanedBlurbs': prune })
        await writeSnapshot('a', [window.scraped('1', { seenAt: old }), window.scraped('2', { seenAt: old })], descriptor)
        await writeSnapshot('b', [window.scraped('2', { seenAt: old })], descriptor)
        await pruneDetached([await detachSnapshot('a')])
        return blurbKeys()
      }
      return { on: await run(true), off: await run(false) }
    }, { descriptor: DESCRIPTOR, HOUR })

    assert.deepEqual(result.on, ['blurb.2'], '1 went; 2 is on list b')
    assert.deepEqual(result.off, ['blurb.1', 'blurb.2'], 'left for the discard button')
  })

  test('a list stored again under a detached key is the newer, and restoring leaves it be', async () => {
    const result = await page.evaluate(async (descriptor) => {
      const { writeSnapshot, writeMisses, detachSnapshot, restoreSnapshot } = window.Store
      await window.reset()
      await writeSnapshot('a', [window.scraped('1')], descriptor)
      await writeMisses('a', ['9'])
      const detached = await detachSnapshot('a')
      await writeSnapshot('a', [window.scraped('3')], descriptor)
      const restored = await restoreSnapshot(detached)
      const all = await window.store()
      return { restored, ids: all['cache.searchLists'].a.ids, misses: all['cache.searchMisses'] }
    }, DESCRIPTOR)

    assert.equal(result.restored, false)
    assert.equal(result.ids, '3')
    assert.deepEqual(result.misses, {}, 'nor what the older one missed')
  })

  test('a detached list let go once a newer one is stored under its key prunes only what nothing holds, the newer one\'s works kept', async () => {
    const result = await page.evaluate(async ({ descriptor, past }) => {
      const { writeSnapshot, detachSnapshot, restoreSnapshot, pruneDetached } = window.Store
      const old = Date.now() - past
      const blurbKeys = async () => Object.keys(await window.store()).filter(key => key.startsWith('blurb.')).sort()
      await window.reset({ 'option.pruneOrphanedBlurbs': true })
      await writeSnapshot('a', [window.scraped('1', { seenAt: old }), window.scraped('2', { seenAt: old })], descriptor)
      const detached = await detachSnapshot('a')
      await writeSnapshot('a', [window.scraped('2', { seenAt: old }), window.scraped('3', { seenAt: old })], descriptor)
      const newer = (await window.store())['cache.searchLists'].a
      const restored = await restoreSnapshot(detached)
      await pruneDetached([detached])
      return { restored, newer, after: (await window.store())['cache.searchLists'].a, blurbs: await blurbKeys() }
    }, { descriptor: DESCRIPTOR, past: 2 * ORPHAN_GRACE_MS })

    assert.equal(result.restored, false)
    assert.deepEqual(result.after, result.newer, 'the newer list is left as it is')
    assert.deepEqual(result.blurbs, ['blurb.2', 'blurb.3'], '1 went; 2 and 3 are the newer list\'s')
  })

  test('stored works stand in for a fetch only while they are recent', async () => {
    const result = await page.evaluate(async ({ descriptor, HOUR }) => {
      const { writeSnapshot, readStoredWorks } = window.Store
      await window.reset()
      await writeSnapshot('a', [window.scraped('1'), window.scraped('2', { seenAt: Date.now() - 48 * HOUR })], descriptor)
      return (await readStoredWorks(['1', '2', '3'], 24 * HOUR)).map(work => work.workId)
    }, { descriptor: DESCRIPTOR, HOUR })
    assert.deepEqual(result, ['1'])
  })

  test('migration: lists become ids, blurbs are stored once, and the old value goes', async () => {
    const result = await page.evaluate(async (descriptor) => {
      const { migrate, readSnapshot } = window.Store
      await window.reset({
        'cache.searchSnapshots': {
          'read-works:me': { version: 2, scrapedAt: 200, descriptor, blurbsHtml: [window.blurb('5', { reading: true, title: 'New' }).trim(), window.blurb('6').trim()] },
          'tag-works:x': { version: 1, scrapedAt: 100, blurbsHtml: [window.blurb('5', { title: 'Old' }).trim()] },
        },
      })
      await migrate()
      const migrated = await window.store()
      // Idempotent: a second run (an import, the next update) changes nothing.
      window.__writes.length = 0
      await migrate()
      const secondRunWrites = window.__writes.length
      const read = await readSnapshot('read-works:me')
      const tag = await readSnapshot('tag-works:x')
      return {
        keys: Object.keys(migrated).filter(key => !key.startsWith('option.')).sort(),
        lists: migrated['cache.searchLists'],
        meta5: migrated['blurbData.5'],
        stored: JSON.stringify(migrated),
        secondRunWrites,
        read: read.works.map(work => [work.title, !!work.el.querySelector('h4.viewed')]),
        tag: tag.works.map(work => [work.title, !!work.el.querySelector('h4.viewed')]),
      }
    }, DESCRIPTOR)

    assert.deepEqual(result.keys, ['blurb.5', 'blurb.6', 'blurbData.5', 'blurbData.6', 'blurbIndex', 'cache.searchLists'])
    assert.equal(result.lists['read-works:me'].ids, '5,6')
    assert.equal(result.lists['tag-works:x'].ids, '5')
    assert.deepEqual(result.lists['read-works:me'].descriptor, DESCRIPTOR)
    assert.equal(result.meta5.pv, 0, 'moved, not parsed')
    assert.equal(result.meta5.seenAt, 200, 'the newest copy won')
    assert.ok(!result.stored.includes('SECRET'), 'no session token survives the move')
    assert.equal(result.secondRunWrites, 0)
    assert.deepEqual(result.read, [['New', true], ['Work 6', false]])
    assert.deepEqual(result.tag, [['New', false]], 'the shared blurb, without the read list’s block')
  })

  test('the job runner’s parsed read needs no markup', async () => {
    const result = await page.evaluate(async (descriptor) => {
      const { writeSnapshot, readSnapshotData } = window.Store
      await window.reset()
      await writeSnapshot('a', [window.scraped('1', { title: 'T', words: '1,234' })], descriptor)
      const get = window.browser.storage.local.get
      const asked = []
      window.browser.storage.local.get = (keys) => {
        asked.push(keys)
        return get(keys)
      }
      try {
        const data = await readSnapshotData('a')
        return { works: data.works.map(work => [work.workId, work.title, work.words]), asked: JSON.stringify(asked) }
      }
      finally {
        window.browser.storage.local.get = get
      }
    }, DESCRIPTOR)
    assert.deepEqual(result.works, [['1', 'T', 1234]])
    assert.ok(!result.asked.includes('"blurb.1"'), `read ${result.asked}`)
  })
})
