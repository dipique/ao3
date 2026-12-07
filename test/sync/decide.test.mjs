import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import { OPTION_DEFAULTS } from '../../src/common/optionDefaults.ts'
import { pruneToSynced, SYNC_SCHEMA_VERSION, syncedKeys } from '../../src/common/syncCodec.ts'
import { countAlike, decideFirstPull, decidePull, decidePush, deviceOf, heldByBoth, holdsAll, isRemoteNewer, joinSeen, kinOf, questionGone, refuseUnbacked, seenFrom, seenOf, settingsHolding, uploadId, uploadLine, uploadSeen, weighCopy, writerToken } from '../../src/common/syncDecide.ts'
import { rulesFixture, textReplacementsFixture } from './harness.mjs'

const V = SYNC_SCHEMA_VERSION

/** Build a manifest with sensible defaults, and the copy's ID `i`, its line `p` and `o` and its placing `f`, `c` and `e` where they are given. */
function m({ g = 1, h = 'H', w = 'wA', v = V, n = 1, i, p, o, f, c, e } = {}) {
  return { v, n, g, h, w, ...(i ? { i } : {}), ...(p ? { p } : {}), ...(o ? { o } : {}), ...(f ? { f } : {}), ...(c ? { c } : {}), ...(e ? { e } : {}) }
}

describe('isRemoteNewer', () => {
  test('higher generation is newer', () => {
    assert.equal(isRemoteNewer(m({ g: 2 }), { g: 1, h: 'x', w: 'wA' }), true)
    assert.equal(isRemoteNewer(m({ g: 1 }), { g: 2, h: 'x', w: 'wA' }), false)
  })

  test('same generation, different token resolves by token (deterministic)', () => {
    assert.equal(isRemoteNewer(m({ g: 1, w: 'wB' }), { g: 1, h: 'x', w: 'wA' }), true)
    assert.equal(isRemoteNewer(m({ g: 1, w: 'wA' }), { g: 1, h: 'x', w: 'wB' }), false)
  })

  test('same generation and token is not newer', () => {
    assert.equal(isRemoteNewer(m({ g: 1, w: 'wA' }), { g: 1, h: 'x', w: 'wA' }), false)
  })
})

describe('decidePush', () => {
  const local = { g: 5, h: 'Hlocal', w: 'wA' }

  test('seeds when sync is empty and we have local state', () => {
    assert.equal(decidePush({ g: 0, h: '', w: '' }, null, 'Hnew'), 'push')
  })

  test('noop when nothing changed and we are in sync', () => {
    assert.equal(decidePush(local, m({ g: 5, w: 'wA' }), 'Hlocal'), 'noop')
  })

  test('pushes our local changes when the cloud has not advanced', () => {
    assert.equal(decidePush(local, m({ g: 5, w: 'wA' }), 'Hchanged'), 'push')
  })

  test('pulls instead of clobbering when the cloud advanced under us (offline divergence)', () => {
    // We edited offline (Hchanged) but another device already pushed g=6.
    assert.equal(decidePush(local, m({ g: 6, w: 'wB' }), 'Hchanged'), 'pull')
  })

  test('pulls when no local changes but cloud is newer', () => {
    assert.equal(decidePush(local, m({ g: 6, w: 'wB' }), 'Hlocal'), 'pull')
  })

  test('blocked by a newer sync version (this browser is behind)', () => {
    assert.equal(decidePush(local, m({ g: 9, v: V + 1 }), 'Hchanged'), 'blocked')
    assert.equal(decidePush(local, m({ g: 9, v: V + 1 }), 'Hlocal'), 'blocked', 'even with nothing to push')
  })

  test('an older build\'s copy is replaced by a browser that has synced before', () => {
    // Whatever its generation, and whether or not anything changed here.
    assert.equal(decidePush(local, m({ g: 50, v: V - 1 }), 'Hlocal'), 'push')
    assert.equal(decidePush(local, m({ g: 2, v: V - 1 }), 'Hchanged'), 'push')
  })

  test('a browser that has never synced waits instead of replacing an older build\'s copy', () => {
    assert.equal(decidePush({ g: 0, h: '', w: '' }, m({ g: 5, v: V - 1 }), 'Hnew'), 'wait')
  })

  test('the version compared against is the one passed in', () => {
    assert.equal(decidePush(local, m({ g: 5, w: 'wA', v: 3 }), 'Hchanged', 3), 'push')
    assert.equal(decidePush(local, m({ g: 5, w: 'wA', v: 3 }), 'Hchanged', 2), 'blocked')
  })

  test('lost same-gen race resolves to pull', () => {
    // We think we are at g=6/wA, but the cloud shows g=6/wB (a competitor won).
    assert.equal(decidePush({ g: 6, h: 'Hmine', w: 'wA' }, m({ g: 6, w: 'wB' }), 'Hmine'), 'pull')
  })
})

describe('decidePull', () => {
  const local = { g: 5, h: 'H', w: 'wA' }

  test('noop when sync is empty', () => {
    assert.equal(decidePull(local, null), 'noop')
  })

  test('noop on our own echo (same gen + token)', () => {
    assert.equal(decidePull(local, m({ g: 5, w: 'wA' })), 'noop')
  })

  test('noop on an older/equal generation', () => {
    assert.equal(decidePull(local, m({ g: 4, w: 'wB' })), 'noop')
  })

  test('pulls a newer generation', () => {
    assert.equal(decidePull(local, m({ g: 6, w: 'wB' })), 'pull')
  })

  test('pulls a same-gen overwrite that won the tie-break', () => {
    assert.equal(decidePull(local, m({ g: 5, w: 'wB' })), 'pull')
  })

  test('blocked by a newer sync version', () => {
    assert.equal(decidePull(local, m({ g: 9, v: V + 1 })), 'blocked')
  })

  test('never adopts an older build\'s copy, however new', () => {
    assert.equal(decidePull(local, m({ g: 9, v: V - 1 })), 'wait')
    assert.equal(decidePull({ g: 0, h: '', w: '' }, m({ g: 1, v: V - 1 })), 'wait')
  })
})

/**
 * The first pull a browser makes with nothing agreed, as sync is turned on:
 * whether the synced copy is adopted, this browser's settings are sent over
 * it, the two already agree, or the reader is asked which to keep.
 */
describe('decideFirstPull', () => {
  /** A browser's options: the defaults, with `update` over them. */
  const withOptions = (update = {}) => ({ ...structuredClone(OPTION_DEFAULTS), ...structuredClone(update) })
  /** The synced copy a browser holding `update` writes. */
  const copyOf = (update = {}) => pruneToSynced(withOptions(update), OPTION_DEFAULTS)
  const KEYS = syncedKeys(OPTION_DEFAULTS)
  const decide = (here, copy, keys = KEYS) => decideFirstPull(withOptions(here), copy, OPTION_DEFAULTS, keys)

  const MINE = { rules: rulesFixture(40), wordsPerMinute: 350 }
  const THEIRS = { rules: rulesFixture(38), textReplacements: textReplacementsFixture(3) }

  test('a copy holding nothing beyond defaults: this browser\'s settings are sent', () => {
    assert.deepEqual(decide(MINE, copyOf()), { kind: 'send' })
  })

  test('a new profile adopts the copy', () => {
    assert.deepEqual(decide({}, copyOf(THEIRS)), { kind: 'adopt' })
  })

  test('both holding nothing beyond defaults agree, with nothing to send', () => {
    assert.deepEqual(decide({}, copyOf()), { kind: 'agree' })
  })

  test('a matching copy agrees', () => {
    assert.deepEqual(decide(MINE, copyOf(MINE)), { kind: 'agree' })
  })

  test('a copy that differs from this browser\'s own settings asks', () => {
    assert.deepEqual(decide(MINE, copyOf(THEIRS)), { kind: 'ask', loss: null })
    assert.deepEqual(decide(MINE, copyOf({ ...MINE, wordsPerMinute: 351 })), { kind: 'ask', loss: null }, 'however small the difference')
  })

  test('a copy the deletion guard would hold asks, saying what using it would remove', () => {
    const { kind, loss } = decide(MINE, copyOf({ rules: rulesFixture(1) }))
    assert.equal(kind, 'ask')
    assert.deepEqual(loss.rules, { removed: 39, of: 40 })
  })

  test('device-local settings are not this browser\'s settings to send or lose', () => {
    const local = { theme: { chosen: 'inherit', current: 'dark' }, user: { userId: 'reader' }, verbose: true, savedLists: { v: 1, lists: { a: { id: 'a', kind: 'tag-works', url: '/tags/Tea', title: 'Tea' } } } }
    assert.deepEqual(decide(local, copyOf(THEIRS)), { kind: 'adopt' })
    assert.deepEqual(decide({ ...local, ...THEIRS }, copyOf(THEIRS)), { kind: 'agree' })
  })

  describe('a writer that knew fewer options', () => {
    const narrower = KEYS.filter(key => key !== 'wordsPerMinute')

    test('what it never knew of is no difference', () => {
      assert.deepEqual(decide(MINE, copyOf({ rules: MINE.rules }), narrower), { kind: 'agree' })
      assert.deepEqual(decide(MINE, copyOf({ rules: MINE.rules }), KEYS), { kind: 'ask', loss: null }, 'a writer that knew it left it at its default')
    })

    test('a copy holding nothing beyond defaults still takes this browser\'s settings', () => {
      assert.deepEqual(decide({ wordsPerMinute: 350 }, copyOf(), narrower), { kind: 'send' })
    })
  })
})

/**
 * Each synced copy carries an ID, the same through every upload over it, and
 * each browser keeps the ID of the copy it last agreed with. A copy under
 * another ID is one another browser started, which replaces every setting
 * here if taken as an update.
 */
describe('the synced copy\'s ID', () => {
  /** Agreed with a copy under `i`: this browser's own, unless said otherwise. */
  const agreed = (i = 'mine') => ({ g: 5, h: 'H', w: 'wA', ...(i ? { i } : {}) })
  /** Nothing agreed, as sync turns on. */
  const NOTHING = { g: 0, h: '', w: '' }

  describe('weighCopy', () => {
    test('nothing agreed, as sync turns on: weighed as turning sync on weighs a copy, whatever the IDs', () => {
      assert.deepEqual(weighCopy(NOTHING, m({ i: 'theirs' })), { weigh: 'first', id: 'theirs' })
      assert.deepEqual(weighCopy(NOTHING, m()), { weigh: 'first' })
      assert.deepEqual(weighCopy({ ...NOTHING, i: 'theirs' }, m({ i: 'theirs' })), { weigh: 'first', id: 'theirs' }, 'an ID on no agreement agrees on nothing')
    })

    test('nothing agreed, with the ID turning sync off gave this browser: a copy with no ID leaves it in place', () => {
      assert.deepEqual(weighCopy({ ...NOTHING, i: 'mine' }, m()), { weigh: 'first', id: 'mine' })
    })

    test('the agreed ID: an ordinary update', () => {
      assert.deepEqual(weighCopy(agreed(), m({ g: 6, i: 'mine' })), { weigh: 'update', id: 'mine' })
    })

    test('another ID: a copy another browser started, weighed as turning sync on weighs one, taking its ID', () => {
      assert.deepEqual(weighCopy(agreed(), m({ g: 6, i: 'theirs' })), { weigh: 'other', id: 'theirs' })
    })

    test('no agreed ID while synced, as on a browser upgraded from a build before it: the first copy with one is an update, and its ID is taken', () => {
      assert.deepEqual(weighCopy(agreed(null), m({ g: 6, i: 'theirs' })), { weigh: 'update', id: 'theirs' })
    })

    test('a copy with no ID, as a build from before it writes: an update, keeping the agreed ID', () => {
      assert.deepEqual(weighCopy(agreed(), m({ g: 6 })), { weigh: 'update', id: 'mine' })
      assert.deepEqual(weighCopy(agreed(null), m({ g: 6 })), { weigh: 'update' }, 'with no ID on either side, none')
    })
  })

  describe('uploadId', () => {
    const fresh = () => 'new'

    test('the agreed ID, over whatever the cloud holds', () => {
      assert.equal(uploadId(agreed(), m({ i: 'mine' }), false, fresh), 'mine')
      assert.equal(uploadId(agreed(), m(), false, fresh), 'mine', 'over a copy with no ID, it goes back on')
      assert.equal(uploadId(agreed(), m({ i: 'theirs' }), false, fresh), 'mine', 'over another ID it never pulled, its own')
    })

    test('keeping this browser\'s settings, or sending them over a copy silently: under the copy\'s ID', () => {
      assert.equal(uploadId(agreed(), m({ i: 'theirs' }), true, fresh), 'theirs')
      assert.equal(uploadId(NOTHING, m({ i: 'theirs' }), true, fresh), 'theirs', 'as sync turns on')
      assert.equal(uploadId(agreed(), m(), true, fresh), 'mine', 'a copy with no ID takes the agreed one')
      assert.equal(uploadId(NOTHING, m(), true, fresh), undefined, 'with no ID on either side, none')
    })

    test('seeding an empty store: a new ID', () => {
      assert.equal(uploadId(NOTHING, null, false, fresh), 'new')
      assert.equal(uploadId(agreed(null), null, false, fresh), 'new')
      assert.equal(uploadId(agreed(), null, false, fresh), 'mine', 'a store emptied under an agreement keeps it')
    })

    test('with no ID of its own: none over a copy without one, and a new one over a copy whose ID it never agreed with', () => {
      assert.equal(uploadId(agreed(null), m(), false, fresh), undefined)
      assert.equal(uploadId(agreed(null), m({ i: 'theirs' }), false, fresh), 'new')
      assert.equal(uploadId(agreed(null), m({ g: 5, w: 'wB', i: 'theirs' }), false, fresh), 'new', 'another browser\'s copy at its generation')
    })

    test('with no ID of its own, over the very copy it agreed with, which a build from before the ID agreed with unrecorded: that copy\'s ID', () => {
      assert.equal(uploadId(agreed(null), m({ g: 5, w: 'wA', i: 'theirs' }), false, fresh), 'theirs')
    })

    test('over a copy at an older sync version, which is never adopted: as over an empty store', () => {
      assert.equal(uploadId(agreed(null), m({ v: V - 1 }), false, fresh, V), 'new')
      assert.equal(uploadId(agreed(), m({ v: V - 1 }), false, fresh, V), 'mine')
    })

    test('makes an ID only when it writes a new one', () => {
      let made = 0
      const counted = () => `new-${++made}`
      uploadId(agreed(), m({ i: 'theirs' }), false, counted)
      uploadId(agreed(), m({ i: 'theirs' }), true, counted)
      uploadId(agreed(null), m(), false, counted)
      assert.equal(made, 0)
      assert.equal(uploadId(NOTHING, null, false, counted), 'new-1')
    })
  })

  describe('questionGone', () => {
    /** The question a copy under another ID raised. */
    const ASKED = { reason: 'first-sync', otherCopy: true, g: 6, w: 'wB', at: 0, backedUp: true, backupFailed: false, loss: null }

    test('a question a copy under another ID raised goes once the cloud holds a copy under the agreed ID again', () => {
      assert.equal(questionGone(ASKED, agreed(), m({ g: 5, w: 'wA', i: 'mine' })), true)
    })

    test('it stands over the copy asked about, a third ID, a copy with no ID, or none', () => {
      assert.equal(questionGone(ASKED, agreed(), m({ g: 6, w: 'wB', i: 'theirs' })), false)
      assert.equal(questionGone(ASKED, agreed(), m({ g: 7, w: 'wC', i: 'third' })), false)
      assert.equal(questionGone(ASKED, agreed(), m({ g: 5, w: 'wA' })), false)
      assert.equal(questionGone(ASKED, agreed(), null), false)
      assert.equal(questionGone(ASKED, agreed(null), m({ g: 5, w: 'wA' })), false)
    })

    test('turning sync on\'s question, a held update and the version pauses aren\'t its to end', () => {
      const { otherCopy, ...turningOn } = ASKED
      assert.equal(questionGone(turningOn, agreed(), m({ g: 5, w: 'wA', i: 'mine' })), false)
      const held = { reason: 'held', g: 6, w: 'wB', at: 0, backedUp: true, backupFailed: false, loss: { rules: { removed: 9, of: 10 } } }
      assert.equal(questionGone(held, agreed(), m({ g: 5, w: 'wA', i: 'mine' })), false)
      assert.equal(questionGone({ reason: 'older-cloud', remoteVersion: V - 1 }, agreed(), m({ i: 'mine' })), false)
      assert.equal(questionGone(null, agreed(), m({ i: 'mine' })), false)
    })
  })
})

/**
 * Two browsers answering *Keep* over one copy before either has received the
 * other's upload both upload under the copy's ID. Each *Keep* starts a line of
 * its own, which every upload after it carries on, and a browser whose line
 * comes from its own *Keep* weighs a copy that never saw it as a copy another
 * browser started.
 */
describe('two Keeps at once', () => {
  const ME = 'me'
  const mine = random => writerToken(ME, random)
  /** The line of the copy kept over: another browser's Keep before. */
  const BEFORE = { p: { g: 3, w: writerToken('them', 'b') } }
  /** This browser's Keep upload. */
  const KEEP = { g: 6, w: mine('k') }
  /** The line this browser's Keep starts. */
  const LINE = { p: KEEP, o: BEFORE.p }
  /** Agreed with an upload in the line of this browser's Keep: the Keep itself, or one after it, another browser's or its own. */
  const keeping = (g = KEEP.g, w = KEEP.w) => ({ g, h: 'H', w, i: 'copy', ...LINE })
  /** Another browser's Keep. */
  const THEIRS = { g: 8, w: writerToken('them', 'k') }

  describe('uploadLine', () => {
    test('a Keep, or settings sent, starts a line of its own, chosen over the copy\'s', () => {
      assert.deepEqual(uploadLine(keeping(), { upload: THEIRS, over: LINE }), { p: THEIRS, o: KEEP })
      assert.deepEqual(uploadLine({}, { upload: KEEP, over: {} }), { p: KEEP }, 'over a copy whose line has no Keep')
    })

    test('any other upload carries on the line of the upload its writer agreed with', () => {
      assert.deepEqual(uploadLine(keeping(9, writerToken('them', 'x'))), { p: KEEP, o: BEFORE.p })
      assert.deepEqual(uploadLine({ g: 4, h: 'H', w: mine('seed'), i: 'copy' }), {}, 'a line with no Keep: none')
      assert.deepEqual(uploadLine({ g: 0, h: '', w: '' }), {}, 'nothing agreed')
    })

    test('an upload is carried as its generation and writer token alone', () => {
      assert.deepEqual(uploadLine({ p: { ...KEEP, x: 1 }, o: { ...BEFORE.p, x: 1 } }), { p: KEEP, o: BEFORE.p })
    })
  })

  describe('weighCopy, where the agreed line comes from this browser\'s Keep', () => {
    test('a copy that saw it: an ordinary update', () => {
      const update = { weigh: 'update', id: 'copy' }
      const copy = (g, w, line) => m({ g, w, i: 'copy', ...line })
      assert.deepEqual(weighCopy(keeping(), copy(7, writerToken('them', 'd'), LINE), ME), update, 'another browser\'s edit in its line')
      assert.deepEqual(weighCopy(keeping(9, mine('e')), copy(12, writerToken('third', 'e'), LINE), ME), update, 'however many uploads came between, whoever made them')
      assert.deepEqual(weighCopy(keeping(), copy(8, THEIRS.w, { p: THEIRS, o: KEEP }), ME), update, 'another browser\'s Keep chosen over a copy in its line')
      assert.deepEqual(weighCopy(keeping(), copy(9, writerToken('third', 'e'), { p: THEIRS, o: KEEP }), ME), update, 'an edit in that Keep\'s line')
    })

    test('a copy that never saw it: weighed as a copy another browser started, under its ID', () => {
      const other = { weigh: 'other', id: 'copy' }
      const copy = line => m({ g: 6, w: writerToken('them', 'k'), i: 'copy', ...line })
      assert.deepEqual(weighCopy(keeping(), copy({ p: { g: 6, w: writerToken('them', 'k') }, o: BEFORE.p }), ME), other, 'another Keep over the same copy')
      assert.deepEqual(weighCopy(keeping(), copy(BEFORE), ME), other, 'an edit in the line before')
      assert.deepEqual(weighCopy(keeping(), copy({}), ME), other, 'a line with no Keep')
      assert.deepEqual(weighCopy(keeping(), copy({ p: { g: 4, w: mine('earlier') } }), ME), other, 'a line from an earlier Keep of this browser\'s')
    })

    test('its own Keep is told by the writer token\'s first part, not by a token that merely starts with its ID', () => {
      const lookalike = { g: 6, w: writerToken(`${ME}2`, 'k') }
      assert.deepEqual(weighCopy({ ...keeping(), p: lookalike }, m({ g: 7, w: writerToken('them', 'd'), i: 'copy', ...BEFORE }), ME), { weigh: 'update', id: 'copy' })
    })

    test('a line from another browser\'s Keep, or none: an update whatever the copy\'s line', () => {
      const update = { weigh: 'update', id: 'copy' }
      assert.deepEqual(weighCopy({ ...keeping(), p: THEIRS }, m({ g: 9, w: writerToken('third', 'd'), i: 'copy', ...BEFORE }), ME), update)
      const { p, o, ...none } = keeping()
      assert.deepEqual(weighCopy(none, m({ g: 7, w: writerToken('them', 'd'), i: 'copy', ...BEFORE }), ME), update)
    })

    test('a copy under another ID is weighed so already', () => {
      assert.deepEqual(weighCopy(keeping(), m({ g: 7, i: 'theirs', p: KEEP }), ME), { weigh: 'other', id: 'theirs' })
    })
  })

  describe('questionGone, where the agreed line comes from this browser\'s Keep', () => {
    /** The question a copy that never saw this browser's Keep raised. */
    const ASKED = { reason: 'first-sync', otherCopy: true, g: 7, w: writerToken('them', 'k'), at: 0, backedUp: true, backupFailed: false, loss: null }

    test('it goes once a copy under the agreed ID that saw the Keep is there again: this browser\'s own Keep upload landing last, say', () => {
      assert.equal(questionGone(ASKED, keeping(), m({ g: 6, w: KEEP.w, i: 'copy', ...LINE }), ME), true)
    })

    test('it stands over an older upload under the agreed ID that never saw it', () => {
      assert.equal(questionGone(ASKED, keeping(), m({ g: 5, w: writerToken('third', 'x'), i: 'copy', ...BEFORE }), ME), false)
    })
  })
})

/**
 * Taking the synced settings backs this browser's up first. Where that
 * backup was due and couldn't be written, the first press is refused, and
 * the question records it, so it says this browser's settings aren't backed
 * up before a second press applies them anyway.
 */
describe('refuseUnbacked', () => {
  const HELD = { reason: 'held', g: 6, w: 'wB', at: 0, backedUp: true, backupFailed: false, loss: { rules: { removed: 9, of: 10 } } }
  const FIRST = { reason: 'first-sync', g: 6, w: 'wB', at: 0, backedUp: true, backupFailed: false, loss: null }
  const QUESTIONS = [HELD, FIRST, { ...FIRST, otherCopy: true }]

  test('backed up, or held already by the newest backup of its kind, it goes ahead', () => {
    for (const question of QUESTIONS)
      assert.equal(refuseUnbacked(question, true), null, question.reason)
  })

  test('not backed up where the question says this browser\'s settings are, it is refused, and the question records that they aren\'t', () => {
    for (const question of QUESTIONS)
      assert.deepEqual(refuseUnbacked(question, false), { ...question, backedUp: false, backupFailed: true }, question.reason)
  })

  test('a hold an older build recorded with daily backups off says nothing of a backup: refused the same way', () => {
    const { backupFailed, ...older } = { ...HELD, backedUp: false }
    assert.deepEqual(refuseUnbacked(older, false), { ...older, backupFailed: true })
  })

  test('where the question already says they aren\'t backed up, it goes ahead: the reader answered knowing it', () => {
    for (const question of QUESTIONS)
      assert.equal(refuseUnbacked({ ...question, backedUp: false, backupFailed: true }, false), null, question.reason)
  })
})

describe('placing a synced copy', () => {
  const ME = 'me'
  const up = (g, w) => ({ g, w })
  /**
   * This browser took x's upload at generation 4, which held its own changes
   * up to 2, and has uploaded changes since, last at 6. It keeps that upload
   * of its own and the copy it took.
   */
  const seen = { c: { x: 4, me: 6 } }
  const forks = [{ x: 4, me: 6 }, { x: 4, me: 2 }]
  const agreed = up(6, 'me.6')
  const lineage = { device: ME, forks, seen }
  const kin = (copy, from = lineage, agreement = agreed) => kinOf(copy, agreement, from)

  const ahead = { g: 7, w: 'x.7', c: { x: 7, me: 6 } }
  /** Made from x's upload at 4, by a writer that names no copy it keeps. */
  const beside = (g, device = 'x') => ({ g, w: `${device}.${g}`, c: { x: 4, me: 2, [device]: g } })
  /** As `beside`, by a writer that keeps x's upload at 4 too. */
  const besideBoth = (g, device = 'z') => ({ ...beside(g, device), f: [{ x: 4, me: 2 }] })
  /** Made by x from this browser's upload at 5, which this browser no longer keeps and x does. */
  const taken = g => ({ g, w: `x.${g}`, c: { x: g, me: 5 }, f: [{ x: 4, me: 5 }] })
  /** Made from x's upload at 3, which neither browser keeps. */
  const unplaced = g => ({ g, w: `z.${g}`, c: { x: 3, z: g }, f: [{ x: 2 }] })

  describe('what a browser\'s settings hold', () => {
    test('a copy taken whole: what it counts, from where it counts', () => {
      assert.deepEqual(seenOf({ g: 7, w: 'x.7', c: { x: 7, me: 6 } }), { c: { x: 7, me: 6 } })
      assert.deepEqual(seenOf({ g: 7, w: 'x.7', c: { x: 7 }, e: { g: 3, w: 'q.3', extra: 1 } }), { e: up(3, 'q.3'), c: { x: 7 } })
    })

    test('a copy that counts nothing is where the count starts', () => {
      assert.deepEqual(seenOf({ g: 7, w: 'old.7', e: up(3, 'q.3') }), { e: up(7, 'old.7'), c: {} })
      assert.deepEqual(seenFrom({ g: 7, w: 'old.7', h: 'H' }), { e: up(7, 'old.7'), c: {} })
    })

    test('with nothing agreed, nothing is held and the count starts with the copy', () => {
      assert.deepEqual(seenFrom({ g: 0, w: '' }), { c: {} })
    })

    test('an upload of its device\'s own changes holds what its writer held, and itself', () => {
      assert.deepEqual(uploadSeen({ c: { x: 4, me: 6 } }, { device: ME, g: 7 }), { c: { x: 4, me: 7 } })
      assert.deepEqual(uploadSeen({ e: up(3, 'q.3'), c: {}, merged: true }, { device: ME, g: 4 }), { e: up(3, 'q.3'), c: { me: 4 } }, 'and is no merge still to send')
    })

    test('an upload that carries none holds what it was made from, and no more', () => {
      const held = { c: { x: 9, me: 6 }, merged: true }
      assert.deepEqual(uploadSeen(held), { c: { x: 9, me: 6 } })
      assert.notEqual(uploadSeen(held).c, held.c, 'a count of its own')
      assert.deepEqual(uploadSeen({ e: up(3, 'q.3'), c: { x: 9 } }), { e: up(3, 'q.3'), c: { x: 9 } })
    })

    test('a merge holds the later upload of each device, and is still to send', () => {
      assert.deepEqual(joinSeen({ c: { x: 4, me: 6 } }, { c: { x: 9, me: 2, z: 5 } }), { c: { x: 9, me: 6, z: 5 }, merged: true })
      assert.deepEqual(joinSeen({ e: up(3, 'q.3'), c: {} }, { e: up(3, 'q.3'), c: { z: 5 } }), { e: up(3, 'q.3'), c: { z: 5 }, merged: true })
    })

    test('two counts are compared where they start from the same upload', () => {
      assert.equal(countAlike({ c: { x: 1 } }, { c: {} }), true)
      assert.equal(countAlike({ e: up(3, 'q.3'), c: {} }, { e: { ...up(3, 'q.3'), extra: 1 }, c: { x: 4 } }), true)
      assert.equal(countAlike({ e: up(3, 'q.3'), c: {} }, { c: {} }), false)
      assert.equal(countAlike({ e: up(3, 'q.3'), c: {} }, { e: up(3, 'other.3'), c: {} }), false)
      assert.equal(countAlike({ e: up(3, 'q.3'), c: {} }, { e: up(4, 'q.3'), c: {} }), false)
    })

    test('a token names its device up to its last dot', () => {
      assert.equal(deviceOf('x.9'), 'x')
      assert.equal(deviceOf('a.b.9'), 'a.b')
      assert.equal(deviceOf('x9'), 'x9', 'one with no dot is a device of its own')
    })
  })

  describe('comparing what two copies hold', () => {
    test('one holds all of another where it counts every device as far', () => {
      assert.equal(holdsAll({ x: 4, me: 6 }, { x: 4, me: 2 }), true)
      assert.equal(holdsAll({ x: 4, me: 6 }, { x: 4, me: 6 }), true, 'the same holds all of itself')
      assert.equal(holdsAll({ x: 4, me: 6 }, {}), true)
      assert.equal(holdsAll({ x: 4, me: 6 }, { x: 5 }), false)
      assert.equal(holdsAll({ x: 4, me: 6 }, { z: 1 }), false, 'a device it doesn\'t count')
      assert.equal(holdsAll({}, { z: 1 }), false)
    })

    test('both hold the earlier upload of each device both count', () => {
      assert.deepEqual(heldByBoth({ x: 4, me: 6 }, { x: 9, me: 2, z: 5 }), { x: 4, me: 2 })
      assert.deepEqual(heldByBoth({ x: 9, me: 2, z: 5 }, { x: 4, me: 6 }), { x: 4, me: 2 })
      assert.deepEqual(heldByBoth({ x: 4 }, { z: 5 }), {})
    })
  })

  describe('settingsHolding: the settings to merge against', () => {
    /** Says what was merged, and against what. */
    const merge = (base, one, other) => `(${one}+${other} from ${base})`
    const holding = (target, kept) => settingsHolding(target, kept, merge)

    test('the copy that holds just the target, wherever it is kept', () => {
      const kept = [{ c: { x: 4, me: 6 }, settings: 'mine' }, { c: { x: 4, me: 2 }, settings: 'taken' }]
      assert.equal(holding({ x: 4, me: 2 }, kept), 'taken')
      assert.equal(holding({ me: 6, x: 4 }, kept), 'mine')
    })

    test('it is used whole, over copies that would merge into it', () => {
      const kept = [{ c: { z: 3 }, settings: 'z' }, { c: { x: 4 }, settings: 'x' }, { c: { x: 4, z: 3 }, settings: 'both' }, { c: {}, settings: 'start' }]
      assert.equal(holding({ x: 4, z: 3 }, kept), 'both')
    })

    test('a copy that holds nothing is the one for nothing held', () => {
      assert.equal(holding({}, [{ c: { x: 1 }, settings: 'later' }, { c: {}, settings: 'start' }]), 'start')
    })

    test('none where no copy kept comes to it', () => {
      assert.equal(holding({ x: 4, me: 2 }, []), undefined)
      assert.equal(holding({ x: 4, me: 2 }, [{ c: { x: 4, me: 3 }, settings: 'more' }]), undefined, 'one that holds more is not it')
      assert.equal(holding({ x: 4, me: 2 }, [{ c: { x: 4, me: 1 }, settings: 'less' }]), undefined, 'nor one that holds less')
      assert.equal(holding({ x: 4 }, [{ c: {}, settings: 'start' }]), undefined)
    })

    test('two copies that come to it together, merged against the copy that holds what both do', () => {
      const kept = [{ c: { x: 1, z: 3 }, settings: 'z' }, { c: { x: 4 }, settings: 'x' }, { c: { x: 1 }, settings: 'start' }]
      assert.equal(holding({ x: 4, z: 3 }, kept), '(z+x from start)')
    })

    test('not where the copy the two would merge against isn\'t kept', () => {
      const kept = [{ c: { x: 1, z: 3 }, settings: 'z' }, { c: { x: 4 }, settings: 'x' }]
      assert.equal(holding({ x: 4, z: 3 }, kept), undefined)
    })

    test('three, each merged into what the ones before came to', () => {
      const kept = [{ c: { x: 1, z: 3 }, settings: 'z' }, { c: { x: 1, y: 2 }, settings: 'y' }, { c: { x: 4 }, settings: 'x' }, { c: { x: 1 }, settings: 'start' }]
      assert.equal(holding({ x: 4, y: 2, z: 3 }, kept), '((z+y from start)+x from start)')
    })

    test('a copy that holds an upload beyond the target is left out', () => {
      const kept = [{ c: { x: 1, z: 4 }, settings: 'later z' }, { c: { x: 1, z: 3 }, settings: 'z' }, { c: { x: 4 }, settings: 'x' }, { c: { x: 1 }, settings: 'start' }]
      assert.equal(holding({ x: 4, z: 3 }, kept), '(z+x from start)')
    })

    test('a copy that holds no more than one already used is not merged again', () => {
      const kept = [{ c: { x: 4, z: 3 }, settings: 'both' }, { c: { x: 4 }, settings: 'x' }, { c: { z: 2 }, settings: 'early z' }, { c: {}, settings: 'start' }]
      assert.equal(holding({ x: 4, z: 3, y: 1 }, [...kept, { c: { y: 1 }, settings: 'y' }]), '(both+y from start)')
    })

    test('a later copy that holds all an earlier one does takes its place', () => {
      const kept = [{ c: { x: 2 }, settings: 'early x' }, { c: { x: 4 }, settings: 'x' }, { c: { z: 3 }, settings: 'z' }, { c: {}, settings: 'start' }]
      assert.equal(holding({ x: 4, z: 3 }, kept), '(x+z from start)')
    })

    test('copies that fall short of the target together come to nothing', () => {
      const kept = [{ c: { z: 3 }, settings: 'z' }, { c: { x: 3 }, settings: 'x' }, { c: {}, settings: 'start' }]
      assert.equal(holding({ x: 4, z: 3 }, kept), undefined)
    })
  })

  describe('kinOf', () => {
    test('the upload agreed with is the same copy, told by its token', () => {
      assert.deepEqual(kin({ g: 6, w: 'me.6', c: { x: 4, me: 6 } }), { kin: 'same' })
      assert.deepEqual(kin({ g: 4, w: 'me.6' }, lineage, up(9, 'me.6')), { kin: 'same' }, 'whatever generation the agreement carries')
    })

    test('ahead: it holds every upload this browser\'s settings hold', () => {
      assert.deepEqual(kin(ahead), { kin: 'ahead' })
      assert.deepEqual(kin({ g: 3, w: 'z.3', c: { x: 4, me: 6, z: 3 } }), { kin: 'ahead' }, 'at a generation behind the agreement\'s too')
      assert.deepEqual(kin({ g: 7, w: 'z.7', c: { x: 4, me: 6 } }), { kin: 'ahead' }, 'another upload that holds just the same')
    })

    test('not ahead where it lacks one of them, this browser\'s own latest included', () => {
      assert.notEqual(kin({ g: 9, w: 'x.9', c: { x: 9, me: 5 } }).kin, 'ahead')
      assert.notEqual(kin({ g: 9, w: 'z.9', c: { x: 3, me: 6, z: 9 } }).kin, 'ahead')
    })

    test('behind: this browser\'s settings hold all it holds, and more', () => {
      assert.deepEqual(kin({ g: 5, w: 'me.5', c: { x: 4, me: 5 } }), { kin: 'behind' }, 'an upload of its own older than the one agreed with')
      assert.deepEqual(kin({ g: 3, w: 'x.3', c: { x: 3, me: 2 } }), { kin: 'behind' })
      assert.deepEqual(kin({ g: 9, w: 'z.9', c: { x: 4, me: 2 } }), { kin: 'behind' }, 'however new the upload')
    })

    test('beside: each holds an upload the other doesn\'t, and this browser keeps the copy that holds what both do', () => {
      assert.deepEqual(kin(beside(5)), { kin: 'beside' })
      assert.deepEqual(kin(beside(9)), { kin: 'beside' }, 'whichever upload is newer')
      assert.deepEqual(kin(beside(8, 'z')), { kin: 'beside' })
    })

    test('beside: or keeps copies that merge into it', () => {
      const mine = { device: ME, forks: [{ x: 4, me: 6, z: 3 }, { z: 3 }, { x: 4, me: 2 }, {}], seen: { c: { x: 4, me: 6, z: 3 } } }
      assert.deepEqual(kin({ g: 9, w: 'y.9', c: { x: 4, me: 2, z: 3, y: 9 } }, mine), { kin: 'beside' })
      assert.deepEqual(kin({ g: 9, w: 'y.9', c: { x: 4, me: 2, z: 3, y: 9 } }, { ...mine, forks: mine.forks.slice(0, 3) }), { kin: 'unplaced' }, 'not without the copy those two merge against')
    })

    test('both: its writer keeps such a copy too', () => {
      assert.deepEqual(kin(besideBoth(5)), { kin: 'beside', both: true })
      assert.deepEqual(kin({ ...beside(5, 'z'), f: [{ x: 4, me: 2, z: 5 }, { x: 4 }, { me: 2 }, {}] }), { kin: 'beside', both: true }, 'or copies that merge into it')
    })

    test('not both where the copies its writer keeps hold more, or less', () => {
      assert.deepEqual(kin({ ...beside(5, 'z'), f: [{ x: 4, me: 3 }] }), { kin: 'beside' })
      assert.deepEqual(kin({ ...beside(5, 'z'), f: [{ x: 3, me: 2 }] }), { kin: 'beside' })
      assert.deepEqual(kin({ ...beside(5, 'z'), f: [] }), { kin: 'beside' })
    })

    test('taken: only its writer keeps such a copy', () => {
      assert.deepEqual(kin(taken(9)), { kin: 'taken' })
      assert.deepEqual(kin(besideBoth(5), { device: ME, forks: [], seen }), { kin: 'taken' })
      assert.deepEqual(kin(besideBoth(5), { device: ME, forks: [{ x: 4, me: 6 }], seen }), { kin: 'taken' })
    })

    test('unplaced: neither does', () => {
      assert.deepEqual(kin(unplaced(9)), { kin: 'unplaced' })
      assert.deepEqual(kin({ g: 9, w: 'z.9', c: { x: 3, z: 9 } }), { kin: 'unplaced' }, 'its writer names none')
      assert.deepEqual(kin(beside(5), { device: ME, forks: [], seen }), { kin: 'unplaced' })
    })

    test('unknown: a copy that counts no uploads, however it reads otherwise', () => {
      assert.deepEqual(kin({ g: 9, w: 'old.9' }), { kin: 'unknown' })
      assert.deepEqual(kin({ g: 7, w: 'x.7', f: [{ x: 4, me: 6 }] }), { kin: 'unknown' })
    })

    test('unknown: a copy that counts from another upload than this browser does', () => {
      const counting = { device: ME, forks, seen: { e: up(3, 'q.3'), c: { x: 4, me: 6 } } }
      assert.deepEqual(kin({ ...ahead, e: up(3, 'q.3') }), { kin: 'unknown' })
      assert.deepEqual(kin(ahead, counting), { kin: 'unknown' })
      assert.deepEqual(kin({ ...ahead, e: up(3, 'other.3') }, counting), { kin: 'unknown' })
      assert.deepEqual(kin({ ...ahead, e: up(3, 'q.3') }, counting), { kin: 'ahead' }, 'from the same one, it is placed')
    })

    describe('counting from one upload', () => {
      const from = up(3, 'q.3')
      /** A browser just updated to a build that counts: it holds the upload it agrees with, and has counted nothing since. */
      const updated = { device: ME, forks: [{}], seen: { e: from, c: {} } }

      test('any copy counting from it is ahead of a browser that holds nothing since', () => {
        assert.deepEqual(kin({ g: 4, w: 'z.4', e: from, c: { z: 4 } }, updated, from), { kin: 'ahead' })
      })

      test('the settings agreed on then hold what any two such copies both do', () => {
        const uploaded = { device: ME, forks: [{ me: 4 }, {}], seen: { e: from, c: { me: 4 } } }
        assert.deepEqual(kin({ g: 4, w: 'z.4', e: from, c: { z: 4 }, f: [{}] }, uploaded, up(4, 'me.4')), { kin: 'beside', both: true })
        assert.deepEqual(kin({ g: 4, w: 'z.4', e: from, c: { z: 4 } }, uploaded, up(4, 'me.4')), { kin: 'beside' })
      })
    })
  })

  describe('deciding from how the copy stands', () => {
    const local = { g: 6, h: 'H', w: 'me.6', i: 'copy' }
    const copy = placing => m({ i: 'copy', ...placing })
    const pull = (remote, agreement = local, from = lineage) => decidePull(agreement, copy(remote), V, from)
    const push = (remote, hashNow = 'H', from = lineage) => decidePush(local, copy(remote), hashNow, V, from)
    const same = { g: 6, w: 'me.6', c: { x: 4, me: 6 } }
    const behind = { g: 5, w: 'me.5', c: { x: 4, me: 5 } }
    const unknown = g => ({ g, w: `old.${g}` })

    describe('decidePull', () => {
      test('the upload agreed with is left alone', () => {
        assert.equal(pull(same), 'noop')
      })

      test('a copy ahead is pulled, at a generation behind the agreement\'s too', () => {
        assert.equal(pull(ahead), 'pull')
        assert.equal(pull({ g: 3, w: 'z.3', c: { x: 4, me: 6, z: 3 } }), 'pull')
      })

      test('a copy behind has this browser upload again, over it', () => {
        assert.equal(pull(behind), 'push')
        assert.equal(pull({ g: 9, w: 'z.9', c: { x: 4, me: 2 } }), 'push', 'however new the copy')
      })

      test('a copy beside is merged, whichever is newer, where only this browser can', () => {
        assert.equal(pull(beside(9)), 'merge')
        assert.equal(pull(beside(5)), 'merge')
      })

      test('where either browser can merge, the one whose upload is older does, and the other uploads again', () => {
        assert.equal(pull(besideBoth(7)), 'merge')
        assert.equal(pull(besideBoth(5)), 'push')
        assert.equal(pull(besideBoth(6, 'z')), 'merge', 'at one generation, the token decides')
        assert.equal(pull(besideBoth(6, 'a')), 'push')
      })

      test('where only its writer can merge, this browser uploads again, however new the copy', () => {
        assert.equal(pull(taken(9)), 'push')
        assert.equal(pull(taken(6)), 'push')
      })

      test('where neither can, the newer upload replaces the other', () => {
        assert.equal(pull(unplaced(9)), 'pull')
        assert.equal(pull(unplaced(5)), 'push')
      })

      test('a copy that can\'t be compared is pulled if it is newer, as with no lineage', () => {
        assert.equal(pull(unknown(9)), 'pull')
        assert.equal(pull(unknown(5)), 'noop')
        assert.equal(decidePull(local, copy(beside(5))), 'noop', 'no lineage given')
        assert.equal(decidePull(local, copy(taken(9))), 'pull')
      })

      test('a copy another browser started is weighed by its generation, however it stands', () => {
        const other = placing => ({ ...placing, i: 'another' })
        assert.equal(pull(other(beside(5))), 'noop')
        assert.equal(pull(other(besideBoth(5))), 'noop')
        assert.equal(pull(other(behind)), 'noop')
        assert.equal(pull(other(taken(9))), 'pull')
      })

      test('so is a copy a Keep stands between this browser and: one it has yet to take, or one the copy\'s writer has', () => {
        const keep = up(7, 'k.7')
        assert.equal(pull({ ...beside(5), p: keep }), 'noop')
        assert.equal(pull({ ...besideBoth(8), p: keep }), 'pull')
        const onKeep = { ...local, p: up(3, 'k.3') }
        assert.equal(pull(taken(9), onKeep), 'pull')
        assert.equal(pull({ ...taken(9), p: up(3, 'other.3') }, onKeep), 'pull', 'a Keep at the same generation by another writer is another line')
        assert.equal(pull({ ...taken(9), p: up(3, 'k.3') }, onKeep), 'push', 'on the one line, it is placed')
        const kept = { ...local, p: up(6, 'me.6') }
        assert.equal(pull(beside(5), kept), 'noop', 'this browser\'s own Keep, which the copy never saw')
        assert.equal(pull({ ...beside(5), p: up(6, 'me.6') }, kept), 'merge')
      })

      test('with nothing agreed yet, any copy is pulled', () => {
        assert.equal(pull(taken(9), { g: 0, h: '', w: '' }, { device: ME, forks: [], seen: { c: {} } }), 'pull')
      })

      test('the sync version still gates everything', () => {
        assert.equal(pull({ ...taken(9), v: V + 1 }), 'blocked')
        assert.equal(pull({ ...beside(5), v: V - 1 }), 'wait')
      })
    })

    describe('decidePush', () => {
      test('over the upload agreed with, changes are pushed', () => {
        assert.equal(push(same, 'Hchanged'), 'push')
        assert.equal(push(same), 'noop')
      })

      test('so is a merge no upload holds yet, though it changed nothing here', () => {
        const merged = { ...lineage, seen: { ...seen, merged: true } }
        assert.equal(push(same, 'H', merged), 'push')
        assert.equal(push(unknown(5), 'H', merged), 'push')
        assert.equal(push(unknown(9), 'H', merged), 'pull', 'a newer copy that can\'t be compared is still taken first')
      })

      test('a copy ahead is pulled first', () => {
        assert.equal(push(ahead, 'Hchanged'), 'pull')
        assert.equal(push(ahead), 'pull')
      })

      test('a copy beside is merged first, changes unsent or not', () => {
        assert.equal(push(beside(5), 'Hchanged'), 'merge')
        assert.equal(push(beside(5)), 'merge')
        assert.equal(push(besideBoth(7), 'Hchanged'), 'merge')
      })

      test('where this browser is to upload again, it does, with nothing changed too', () => {
        for (const remote of [besideBoth(5), taken(9), behind, unplaced(5)]) {
          assert.equal(push(remote), 'push')
          assert.equal(push(remote, 'Hchanged'), 'push')
        }
      })

      test('a newer copy neither browser can merge is pulled first', () => {
        assert.equal(push(unplaced(9), 'Hchanged'), 'pull')
        assert.equal(push(unplaced(9)), 'pull')
      })

      test('a copy that can\'t be compared is weighed as with no lineage', () => {
        assert.equal(push(unknown(9), 'Hchanged'), 'pull')
        assert.equal(push(unknown(5), 'Hchanged'), 'push')
        assert.equal(push(unknown(5)), 'noop')
        assert.equal(decidePush(local, copy(besideBoth(5)), 'H'), 'noop', 'no lineage given')
      })

      test('a copy another browser started is weighed by its generation', () => {
        assert.equal(push({ ...taken(5), i: 'another' }), 'noop')
        assert.equal(push({ ...beside(5), i: 'another' }, 'Hchanged'), 'push')
      })

      test('the sync version still gates everything', () => {
        assert.equal(push({ ...taken(9), v: V + 1 }), 'blocked')
        assert.equal(push({ ...beside(5), v: V - 1 }, 'Hchanged'), 'push')
      })
    })
  })
})
