import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import { applyTagSets, tagSetIndex } from '../../src/common/tagSets.ts'
import { rulePoints, SCORE_MULTIPLIERS, scoreHover, scoreOf } from '../../src/common/workScore.ts'

const defaults = { alwaysShowPriority: 4 }
const rule = (value, props = {}) => ({ target: 'F', value, matcher: 'exact', ...props })
const blurb = tags => ({ tags: tags.map(name => ({ name, type: 'F' })), authors: [], series: [] })

describe('rulePoints', () => {
  test('a rule is worth its priority + 1, so priority 0 still counts', () => {
    assert.equal(rulePoints(rule('x', { behavior: 'highlight' }), defaults), 1)
    assert.equal(rulePoints(rule('x', { behavior: 'highlight', priority: 3 }), defaults), 4)
  })

  test('hide and collapse subtract, always show and highlight add', () => {
    assert.equal(rulePoints(rule('x'), defaults), -1)
    assert.equal(rulePoints(rule('x', { behavior: 'collapse', priority: 2 }), defaults), -3)
    assert.equal(rulePoints(rule('x', { behavior: 'invert' }), defaults), 5)
  })

  test('hide tag and disabled rules are worth nothing', () => {
    assert.equal(rulePoints(rule('x', { behavior: 'hideFilter', priority: 5 }), defaults), 0)
    assert.equal(rulePoints(rule('x', { behavior: 'none', priority: 5 }), defaults), 0)
  })

  test('the multipliers scale each sign, and default to the constant', () => {
    assert.deepEqual(SCORE_MULTIPLIERS, { added: 1, subtracted: 1 })
    const multipliers = { added: 2, subtracted: 0.5 }
    assert.equal(rulePoints(rule('x', { behavior: 'highlight', priority: 1 }), defaults, multipliers), 4)
    assert.equal(rulePoints(rule('x', { priority: 2 }), defaults, multipliers), -1.5)
  })
})

describe('scoreOf', () => {
  test('a priority-2 hide beaten by a priority-4 always show scores 5 − 3 = 2', () => {
    const rules = [rule('Angst', { priority: 2 }), rule('Fluff', { behavior: 'invert', priority: 4 })]
    assert.equal(scoreOf(rules, blurb(['Angst', 'Fluff']), defaults), 2)
  })

  test('a rule matching two tags counts once', () => {
    const contains = rule('tort', { matcher: 'contains', behavior: 'highlight' })
    assert.equal(scoreOf([contains], blurb(['Torture', 'Torture Mention']), defaults), 1)
  })

  test('rules on other subjects count too', () => {
    const author = { target: 'author', value: 'someone', matcher: 'exact', behavior: 'highlight', priority: 1 }
    assert.equal(scoreOf([author], { tags: [], authors: [{ userId: 'someone' }], series: [] }, defaults), 2)
  })

  test('three rules on synonyms count three times before consolidation, and nothing after', () => {
    const rules = ['Gore', 'Blood & Violence', 'Bloody'].map(value => rule(value, { behavior: 'highlight' }))
    const raw = blurb(['Gore', 'Blood & Violence', 'Bloody'])
    assert.equal(scoreOf(rules, raw, defaults), 3)
    const index = tagSetIndex({ enabled: true, sets: [{ action: 'consolidate', inputs: ['Gore', 'Blood & Violence', 'Bloody'], outputs: [{ name: 'Blood' }] }] })
    const consolidated = { ...raw, tags: applyTagSets(raw.tags, index) }
    assert.equal(scoreOf(rules, consolidated, defaults), 0)
    assert.equal(scoreOf([...rules, rule('Blood', { behavior: 'highlight' })], consolidated, defaults), 1)
  })

  test('no rules, no score', () => {
    assert.equal(scoreOf([], blurb(['Fluff']), defaults), 0)
  })
})

describe('scoreHover', () => {
  test('shows the score, a fraction without float noise', () => {
    assert.ok(scoreHover(2).includes('2'))
    assert.ok(scoreHover(-3).includes('-3'))
    assert.ok(scoreHover(0.1 + 0.2).includes('0.3'))
    assert.ok(!scoreHover(0.1 + 0.2).includes('0.30000'))
  })
})
