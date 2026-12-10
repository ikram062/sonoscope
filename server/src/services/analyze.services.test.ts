import { describe, it, expect } from 'vitest'
import { normalizeGenre } from './analyze.services'

describe('normalizeGenre', () => {
  it.each([
    ['HIP_HOP', 'HIP_HOP'],
    ['Hip-Hop', 'HIP_HOP'],
    ['hiphop', 'HIP_HOP'],
    ['R&B', 'RNB'],
    ['Lo-Fi', 'LOFI'],
    ['  electronic ', 'ELECTRONIC'],
    ['Polka', null],
    ['', null],
  ])('%s → %s', (input, expected) => {
    expect(normalizeGenre(input)).toBe(expected)
  })
})
