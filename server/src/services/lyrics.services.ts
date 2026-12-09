// Lyrics for a song, time-synced when possible, and a song search.
//
// Lyrics come from LRCLIB (https://lrclib.net: open, no key): line timings from its
// LRC, and word timings from its "lyricsfile" when it has them. When LRCLIB has
// nothing and LYRICA_URL points at a self-hosted Lyrica (github.com/Wilooper/Lyrica),
// that is asked next.
//
// LRCLIB's lyrics are contributed by its users, not licensed from publishers. Before
// charging for the app, put a licensed provider (e.g. Musixmatch) behind getLyrics():
// the app only sees the Lyrics type below.
//
// Song search: Apple's iTunes Search API (no key), with its 30 s previews, which
// Apple allows to be played next to a link to the song on Apple Music.

import { parse as parseYaml } from 'yaml'
import { appGenre, norm } from './songinfo.services.js'

const TIMEOUT_MS = 7000
const UA = 'Sonoscope/1.0 (https://github.com/ikram062/sonoscope)'
const CACHE_MS = 24 * 3_600_000

export type LyricWord = { start: number; text: string }
export type LyricLine = { start: number; end: number | null; text: string; words?: LyricWord[] | undefined }
export type Lyrics = {
  source: 'lrclib' | 'lyrica'
  /** The release the timings belong to, in seconds (null when unknown). */
  duration: number | null
  instrumental: boolean
  /** Lines with start times in seconds; null when only plain text is known. */
  lines: LyricLine[] | null
  plain: string | null
  /** "word" when lines carry word timings too. */
  sync: 'word' | 'line' | 'none'
}

export type SongHit = {
  title: string
  artist: string
  album: string | null
  released: string | null
  genre: string | null
  /** The app's genre for the catalogue's (HIP_HOP …), or null. */
  appGenre: string | null
  artwork: string | null
  /** 30 s preview (AAC), to play next to the Apple Music link. */
  preview: string | null
  appleUrl: string | null
  duration: number | null
}

async function getJson<T>(url: string): Promise<T | null> {
  try {
    const res = await fetch(url, { headers: { 'User-Agent': UA, Accept: 'application/json' }, signal: AbortSignal.timeout(TIMEOUT_MS) })
    if (!res.ok) return null
    return (await res.json()) as T
  } catch {
    return null
  }
}

const lyricsCache = new Map<string, { at: number; value: Lyrics | null }>()
const searchCache = new Map<string, { at: number; value: SongHit[] }>()

function remember<T>(cache: Map<string, { at: number; value: T }>, key: string, value: T) {
  cache.set(key, { at: Date.now(), value })
  if (cache.size > 500) cache.delete(cache.keys().next().value!)
  return value
}

/* ---------------- LRCLIB ---------------- */

type LrclibTrack = {
  trackName: string
  artistName: string
  duration: number | null
  instrumental: boolean
  plainLyrics: string | null
  syncedLyrics: string | null
  lyricsfile?: string | null
}

/** "[01:02.34] text" lines into timed lines; each ends where the next starts. */
function parseLrc(lrc: string): LyricLine[] {
  const out: LyricLine[] = []
  for (const raw of lrc.split('\n')) {
    const stamps = [...raw.matchAll(/\[(\d+):(\d+(?:\.\d+)?)\]/g)]
    if (!stamps.length) continue
    const text = raw.replace(/\[[^\]]*\]/g, '').trim()
    for (const m of stamps) out.push({ start: Number(m[1]) * 60 + Number(m[2]), end: null, text })
  }
  out.sort((a, b) => a.start - b.start)
  out.forEach((l, i) => (l.end = out[i + 1]?.start ?? null))
  return out.filter((l, i) => l.text || (out[i - 1]?.text ?? '') !== '') // keep one gap marker, drop runs of blanks
}

type LyricsFile = {
  lines?: { text?: string; start_ms?: number; end_ms?: number; words?: { text?: string; start_ms?: number }[] }[]
}

/** LRCLIB's lyricsfile (YAML): lines with word timings. Null when it can't be read. */
function parseLyricsFile(src: string): LyricLine[] | null {
  try {
    const doc = parseYaml(src) as LyricsFile
    const lines = (doc?.lines ?? [])
      .filter((l) => typeof l.start_ms === 'number')
      .map((l) => ({
        start: l.start_ms! / 1000,
        end: typeof l.end_ms === 'number' ? l.end_ms / 1000 : null,
        text: (l.text ?? '').trim(),
        words: (l.words ?? [])
          .filter((w) => typeof w.start_ms === 'number' && w.text)
          .map((w) => ({ start: w.start_ms! / 1000, text: String(w.text) })),
      }))
    return lines.length ? lines : null
  } catch {
    return null
  }
}

function fromLrclib(t: LrclibTrack): Lyrics {
  const words = t.lyricsfile ? parseLyricsFile(t.lyricsfile) : null
  const lines = words ?? (t.syncedLyrics ? parseLrc(t.syncedLyrics) : null)
  return {
    source: 'lrclib',
    duration: t.duration ?? null,
    instrumental: !!t.instrumental,
    lines,
    plain: t.plainLyrics ?? (lines ? lines.map((l) => l.text).join('\n') : null),
    sync: words?.some((l) => l.words?.length) ? 'word' : lines ? 'line' : 'none',
  }
}

/** The best LRCLIB match: same artist and title, closest in length, synced first. */
async function lrclib(title: string, artist: string, duration?: number): Promise<Lyrics | null> {
  if (duration) {
    const exact = await getJson<LrclibTrack>(
      `https://lrclib.net/api/get?${new URLSearchParams({ track_name: title, artist_name: artist, duration: String(Math.round(duration)) })}`,
    )
    if (exact && (exact.syncedLyrics || exact.plainLyrics || exact.instrumental)) return fromLrclib(exact)
  }
  const found = await getJson<LrclibTrack[]>(
    `https://lrclib.net/api/search?${new URLSearchParams({ track_name: title, artist_name: artist })}`,
  )
  const want = norm(title)
  const candidates = (found ?? []).filter((t) => {
    const name = norm(t.trackName)
    return (name === want || name.includes(want) || want.includes(name)) && (t.syncedLyrics || t.plainLyrics)
  })
  if (!candidates.length) return null
  const rank = (t: LrclibTrack) =>
    (t.syncedLyrics ? 0 : 100) + (t.lyricsfile ? 0 : 5) + (duration && t.duration ? Math.abs(t.duration - duration) : 50)
  return fromLrclib(candidates.sort((a, b) => rank(a) - rank(b))[0]!)
}

/* ---------------- Lyrica (optional, self-hosted) ---------------- */

type LyricaReply = {
  status?: string
  data?: {
    source?: string
    lyrics?: string
    timed_lyrics?: { text: string; start_time: number; end_time?: number; words?: { text?: string; word?: string; start_time: number }[] }[]
  }
}

async function lyrica(title: string, artist: string): Promise<Lyrics | null> {
  const base = process.env.LYRICA_URL?.replace(/\/$/, '')
  if (!base) return null
  const r = await getJson<LyricaReply>(
    `${base}/lyrics/?${new URLSearchParams({ artist, song: title, timestamps: 'true', word: 'true' })}`,
  )
  const d = r?.status === 'success' ? r.data : null
  if (!d) return null
  const lines = d.timed_lyrics?.length
    ? d.timed_lyrics.map((l) => ({
        start: l.start_time / 1000,
        end: l.end_time != null ? l.end_time / 1000 : null,
        text: l.text.trim(),
        words: l.words
          ?.filter((w) => w.word ?? w.text)
          .map((w) => ({ start: w.start_time / 1000, text: `${w.word ?? w.text} ` })),
      }))
    : null
  if (!lines && !d.lyrics) return null
  return {
    source: 'lyrica',
    duration: null,
    instrumental: false,
    lines,
    plain: d.lyrics ?? lines?.map((l) => l.text).join('\n') ?? null,
    sync: lines?.some((l) => l.words?.length) ? 'word' : lines ? 'line' : 'none',
  }
}

/** Lyrics for a song, synced when any source has timings. Null when nobody has them. */
export async function getLyrics(title: string, artist: string, duration?: number): Promise<Lyrics | null> {
  const key = `${norm(artist)}|${norm(title)}|${duration ? Math.round(duration) : ''}`
  const hit = lyricsCache.get(key)
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.value
  let value = await lrclib(title, artist, duration)
  if (!value?.lines) value = (await lyrica(title, artist)) ?? value
  return remember(lyricsCache, key, value)
}

/* ---------------- Song search ---------------- */

type ItunesHit = {
  kind?: string
  trackName: string
  artistName: string
  collectionName?: string
  releaseDate?: string
  primaryGenreName?: string
  artworkUrl100?: string
  previewUrl?: string
  trackViewUrl?: string
  trackTimeMillis?: number
}

const COVER =
  /\b(karaoke|originally performed|made famous|in the style of|tribute to|as made famous|backing track|instrumental version|cover version|piano version|piano arrangement|lullaby|8-bit)\b/i

export async function searchSongs(q: string): Promise<SongHit[]> {
  const key = norm(q)
  if (key.length < 2) return []
  const hit = searchCache.get(key)
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.value
  const data = await getJson<{ results: ItunesHit[] }>(
    `https://itunes.apple.com/search?${new URLSearchParams({ term: q, media: 'music', entity: 'song', limit: '25' })}`,
  )
  const seen = new Set<string>()
  const hits: SongHit[] = []
  // Karaoke and tribute re-recordings crowd the catalogue's results for big songs (the
  // top hit for "Redbone" is "Originally Performed by…"); they have no lyrics of their
  // own. Skipped unless the search asks for them.
  const wantsCovers = COVER.test(q)
  for (const t of data?.results ?? []) {
    if (t.kind && t.kind !== 'song') continue
    if (!wantsCovers && (COVER.test(t.trackName) || COVER.test(t.artistName) || COVER.test(t.collectionName ?? ''))) continue
    const id = `${norm(t.artistName)}|${norm(t.trackName)}`
    if (seen.has(id)) continue // the same song on a single and an album
    seen.add(id)
    hits.push({
      title: t.trackName,
      artist: t.artistName,
      album: t.collectionName ?? null,
      released: t.releaseDate ?? null,
      genre: t.primaryGenreName ?? null,
      appGenre: appGenre(t.primaryGenreName ?? null),
      artwork: t.artworkUrl100?.replace(/100x100bb/, '600x600bb') ?? null,
      preview: t.previewUrl ?? null,
      appleUrl: t.trackViewUrl ?? null,
      duration: t.trackTimeMillis ? t.trackTimeMillis / 1000 : null,
    })
  }
  return remember(searchCache, key, hits.slice(0, 8))
}
