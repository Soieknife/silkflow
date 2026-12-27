import { describe, expect, it } from 'vitest'

import { bionicPrefixLength, bionicSegments } from '../../src/reader/bionic'

function collapses(text: string): string {
  return bionicSegments(text)
    .map((segment) => segment.text)
    .join('')
}

function bolds(text: string): string {
  return bionicSegments(text)
    .filter((segment) => segment.bold)
    .map((segment) => segment.text)
    .join('')
}

describe('bionic reading segmentation', () => {
  it('never loses text', () => {
    for (const text of [
      'The quick brown fox jumps over the lazy dog.',
      '　　第一章　朱自清',
      'Hello, world! 你好，世界。',
      '12345 abc ABC',
    ]) {
      expect(collapses(text)).toBe(text)
    }
  })

  it('bolds the leading half of a word', () => {
    expect(bionicPrefixLength('reading')).toBe(4)
    expect(bolds('reading')).toContain('read')
    expect(
      bionicSegments('hello').map((s) => `${s.bold ? '*' : ''}${s.text}`),
    ).toEqual(['*hel', 'lo'])
  })

  it('keeps punctuation and whitespace plain', () => {
    expect(bolds('hi, there.')).toBe('hthe')
    expect(
      bionicSegments('hi,')
        .map((s) => s.text)
        .join(''),
    ).toBe('hi,')
  })

  it('works for CJK runs without spaces', () => {
    expect(bolds('朱自清散文选')).toBe('朱散')
  })

  it('handles a single-letter word', () => {
    expect(bionicsSingle('a')).toBe('a')
  })
})

function bionicsSingle(text: string): string {
  return bionicSegments(text)
    .filter((s) => s.bold)
    .map((s) => s.text)
    .join('')
}
