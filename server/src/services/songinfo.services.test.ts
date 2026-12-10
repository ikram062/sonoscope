import { describe, it, expect } from 'vitest'
import { appGenre, cleanName } from './songinfo.services'

describe('cleanName', () => {
  it.each([
    ['01 - Kanye West - Dear God (Official Audio) [HQ].mp3', 'Kanye West - Dear God'],
    ['Daft_Punk_-_Around_the_World.wav', 'Daft Punk - Around the World'],
    ['C:/Users/me/Music/Nas - N.Y. State of Mind (1080p).mp3', 'Nas - N.Y. State of Mind'],
    ['Drake - Hold On (feat. Majid Jordan).mp3', 'Drake - Hold On (feat. Majid Jordan)'],
  ])('%s → %s', (input, expected) => {
    expect(cleanName(input)).toBe(expected)
  })
})

describe('appGenre', () => {
  it.each([
    ['Hip-Hop/Rap', 'HIP_HOP'],
    ['R&B/Soul', 'RNB'],
    ['Lo-Fi', 'LOFI'],
    ['Dance', 'ELECTRONIC'],
    ['K-Pop', 'POP'],
    ['Classical', null],
    [null, null],
  ])('%s → %s', (input, expected) => {
    expect(appGenre(input)).toBe(expected)
  })
})
