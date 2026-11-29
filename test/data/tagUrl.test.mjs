import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import { tagNameFromURL, tagUrlFromName } from '../../src/common/data.ts'

describe('tagUrlFromName', () => {
  test('writes AO3\'s escapes into the tag\'s works page', () => {
    assert.equal(tagUrlFromName('Blood & Violence'), '/tags/Blood%20*a*%20Violence/works')
    assert.equal(tagUrlFromName('Martin/West'), '/tags/Martin*s*West/works')
  })

  test('round-trips through tagNameFromURL, as a path or a full link', () => {
    for (const name of ['Blood & Violence', 'Martin/West', 'Dr. Who?', '#1 Fan', 'Ünïcode, Commas % Percent']) {
      const path = tagUrlFromName(name)
      assert.equal(tagNameFromURL(path), name)
      assert.equal(tagNameFromURL(new URL(path, 'https://archiveofourown.org').href), name)
    }
  })
})
