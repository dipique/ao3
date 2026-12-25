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

  describe('several rules on one tag', () => {
    const highlight = (value, priority, props = {}) => rule(value, { behavior: 'highlight', priority, ...props })
    const score = (rules, tags = ['Blood']) => scoreOf(rules, blurb(tags), defaults)
    /** The score is the same whichever of the two rules is listed first. */
    const scoresEitherWay = (rules, expected) => {
      assert.equal(score(rules), expected)
      assert.equal(score(rules.toReversed()), expected)
    }

    test('two of equal strength count as one', () => {
      scoresEitherWay([highlight('Blood', 1), highlight('Blood', 1, { target: 'tag' })], 2)
      scoresEitherWay([highlight('Blood', 1), rule('Blood', { behavior: 'invert', priority: 1 })], 2)
    })

    test('only the highest priority counts, whichever way it points', () => {
      scoresEitherWay([highlight('Blood', 1), highlight('Blood', 3, { target: 'tag' })], 4)
      scoresEitherWay([highlight('Blood', 1), rule('Blood', { priority: 2 })], -3)
      scoresEitherWay([highlight('Blood', 3), rule('Blood', { priority: 2 })], 4)
    })

    test('a tie between adding and subtracting adds', () => {
      scoresEitherWay([rule('Blood', { behavior: 'invert', priority: 2 }), rule('Blood', { priority: 2 })], 3)
      scoresEitherWay([highlight('Blood', 0), rule('Blood', { behavior: 'collapse' })], 1)
    })

    test('a rule worth nothing never stands in for one that scores', () => {
      scoresEitherWay([highlight('Blood', 1), rule('Blood', { behavior: 'hideFilter', priority: 9 })], 2)
      scoresEitherWay([highlight('Blood', 1), rule('Blood', { behavior: 'none', priority: 9 })], 2)
    })

    test('each tag has its own strongest rule', () => {
      const contains = highlight('blood', 1, { matcher: 'contains' })
      scoresEitherWay([contains, highlight('Blood', 3)], 4)
      assert.equal(score([contains, highlight('Blood', 3)], ['Blood', 'Bloody']), 6)
    })

    test('two tags combined into one score once, and separately when they aren\'t', () => {
      const rules = [highlight('Blood', 1), highlight('Blood', 1, { target: 'tag' }), highlight('Gore', 1)]
      const raw = blurb(['Blood', 'Gore'])
      assert.equal(scoreOf(rules, raw, defaults), 4)
      const index = tagSetIndex({ enabled: true, sets: [{ action: 'consolidate', inputs: ['Gore'], outputs: [{ name: 'Blood' }] }] })
      assert.equal(scoreOf(rules, { ...raw, tags: applyTagSets(raw.tags, index) }, defaults), 2)
    })

    test('several rules on an author, work or series all count', () => {
      const author = { target: 'author', value: 'someone', matcher: 'exact', behavior: 'highlight', priority: 1 }
      const rules = [author, { ...author, behavior: 'invert' }]
      assert.equal(scoreOf(rules, { tags: [], authors: [{ userId: 'someone' }], series: [] }, defaults), 4)
    })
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

  describe('one rule and two tags consolidated into one', () => {
    const index = tagSetIndex({ enabled: true, sets: [{ action: 'consolidate', inputs: ['oak tree'], outputs: [{ name: 'tree' }] }] })
    const score = (rules, tags) => {
      const raw = blurb(tags)
      return scoreOf(rules, { ...raw, tags: applyTagSets(raw.tags, index) }, defaults)
    }
    const RULES = {
      'exact': rule('tree', { behavior: 'highlight', priority: 1 }),
      'exact, on any tag': rule('tree', { target: 'tag', behavior: 'highlight', priority: 1 }),
      'contains': rule('tree', { matcher: 'contains', behavior: 'highlight', priority: 1 }),
      'regex': rule('tree$', { matcher: 'regex', behavior: 'highlight', priority: 1 }),
    }
    const WORKS = {
      'both tags': ['oak tree', 'tree'],
      'both tags, the prime first': ['tree', 'oak tree'],
      'only the synonym': ['oak tree'],
      'only the prime': ['tree'],
    }
    for (const [kind, treeRule] of Object.entries(RULES)) {
      for (const [has, tags] of Object.entries(WORKS)) {
        test(`a +2 rule (${kind}) scores 2 on a work with ${has}`, () => {
          assert.equal(score([treeRule], tags), 2)
        })
      }
    }

    test('an exact and a contains rule that both match the prime score it once', () => {
      assert.equal(score([RULES.exact, RULES.contains], ['oak tree', 'tree']), 2)
    })

    test('an exact rule left on the synonym adds nothing', () => {
      const synonymRule = rule('oak tree', { behavior: 'highlight', priority: 1 })
      assert.equal(score([RULES.exact, synonymRule], ['oak tree', 'tree']), 2)
    })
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
