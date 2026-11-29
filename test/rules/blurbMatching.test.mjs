import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import { rulesMatchingBlurb } from '../../src/common/rules.ts'

const blurb = (overrides = {}) => ({
  tags: [],
  authors: [],
  series: [],
  ...overrides,
})

const rule = (target, value, props = {}) => ({ target, value, matcher: 'exact', ...props })

describe('rulesMatchingBlurb', () => {
  test('groups the matching rules by subject, in the order tags, authors, anonymous, work, series', () => {
    const fluff = rule('F', 'Fluff')
    const anyFluff = rule('tag', 'flu', { matcher: 'contains' })
    const author = rule('author', 'someone')
    const anonymous = rule('author', 'Anonymous')
    const work = rule('work', '12')
    const series = rule('series', 'A Series')
    const out = rulesMatchingBlurb([series, work, anonymous, author, anyFluff, fluff], blurb({
      tags: [{ name: 'Fluff', type: 'F' }, { name: 'Angst', type: 'F' }],
      authors: [{ userId: 'someone' }],
      anonymous: true,
      work: { id: '12', name: 'A Work' },
      series: [{ id: '3', name: 'A Series' }],
    }))
    assert.deepEqual(out.map(({ subject, rules }) => [subject.kind, rules]), [
      ['tag', [anyFluff, fluff]],
      ['author', [author]],
      ['anonymous', [anonymous]],
      ['work', [work]],
      ['series', [series]],
    ])
    assert.deepEqual(out[0].subject.tag, { name: 'Fluff', type: 'F' })
  })

  test('leaves out subjects no rule matches', () => {
    assert.deepEqual(rulesMatchingBlurb([rule('F', 'Fluff')], blurb({ tags: [{ name: 'Angst', type: 'F' }] })), [])
  })

  test('a rule matching two tags is listed under each', () => {
    const contains = rule('tag', 'tort', { matcher: 'contains' })
    const out = rulesMatchingBlurb([contains], blurb({ tags: [{ name: 'Torture' }, { name: 'Torture Mention' }] }))
    assert.deepEqual(out.map(({ rules }) => rules), [[contains], [contains]])
  })
})
