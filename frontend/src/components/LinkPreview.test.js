import { describe, expect, it } from 'vitest'
import { firstLink } from './LinkPreview'

describe('firstLink', () => {
  it('finds the first web link, without trailing punctuation', () => {
    expect(firstLink('see https://youtu.be/abc?t=1, and http://b.example')).toBe('https://youtu.be/abc?t=1')
    expect(firstLink('(https://example.com/page).')).toBe('https://example.com/page')
    expect(firstLink('[docs](https://example.com/docs)')).toBe('https://example.com/docs')
  })

  it('ignores code and other schemes', () => {
    expect(firstLink('`https://inline.example` ```\nhttps://block.example\n``` ftp://x.example')).toBeUndefined()
    expect(firstLink('no links here')).toBeUndefined()
    expect(firstLink(undefined)).toBeUndefined()
  })
})
