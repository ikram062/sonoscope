// What a song is, from its file name: the Apple Music catalogue (iTunes Search
// API, no key) for the match, cover, album, release date and genre; Genius
// (GENIUS_ACCESS_TOKEN, optional) for the story, the credits and what it
// samples; Wikipedia's summary when Genius has no description.

const TIMEOUT_MS = 6000
const UA = 'Sonoscope/1.0 (song info lookup)'

export type SongRef = { title: string; artist: string; url: string }

export type SongInfo = {
  title: string
  artist: string
  album: string | null
  /** ISO date. */
  released: string | null
  /** The catalogue's genre, e.g. "Hip-Hop/Rap". */
  genre: string | null
  artwork: string | null
  appleUrl: string | null
  /** "exact": the file name names both the artist and the title; "likely": the title only. */
  match: 'exact' | 'likely'
  about: { text: string; source: 'Genius' | 'Wikipedia'; url: string } | null
  geniusUrl: string | null
  producers: string[]
  writers: string[]
  samples: SongRef[]
  sampledIn: SongRef[]
}

/** Accent-, case- and punctuation-free, for comparing names. */
export const norm = (s: string) =>
  s
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()

const NOISE =
  /\b(official|video|audio|lyrics?|visuali[sz]er|hd|hq|4k|explicit|clean|remaster(ed)?|music video|mv|full song|extended|original mix)\b/i

/** "01 - Kanye West - Dear God (Official Audio) [HQ].mp3" → "Kanye West - Dear God". */
export function cleanName(fileName: string) {
  let s = fileName.replace(/^.*[\\/]/, '').replace(/\.[a-z0-9]{2,5}$/i, '')
  s = s.replace(/[_]+/g, ' ')
  // Bracketed bits that are about the upload, not the song.
  s = s.replace(/[([{]([^)\]}]*)[)\]}]/g, (m, inner: string) => (NOISE.test(inner) || /\d{3,4}p|kbps/i.test(inner) ? ' ' : m))
  s = s.replace(/^\s*\d{1,3}\s*[-.)]\s*/, '') // track numbers
  s = s.replace(/\s+/g, ' ').trim()
  return s
}

/** The title without "(feat. …)", "- Remastered 2011" and the like. */
const coreTitle = (t: string) => norm(t.replace(/\s*[([].*?(feat|ft|with|remaster|version|edit|mix).*?[)\]]/gi, '').replace(/\s+-\s+.*$/, ''))

async function getJson<T>(url: string, headers: Record<string, string> = {}): Promise<T | null> {
  try {
    const res = await fetch(url, { headers: { 'User-Agent': UA, Accept: 'application/json', ...headers }, signal: AbortSignal.timeout(TIMEOUT_MS) })
    if (!res.ok) return null
    return (await res.json()) as T
  } catch {
    return null
  }
}

type ItunesTrack = {
  trackName: string
  artistName: string
  collectionName?: string
  releaseDate?: string
  primaryGenreName?: string
  artworkUrl100?: string
  trackViewUrl?: string
  kind?: string
}

/** The catalogue's best match for a cleaned file name, and how sure it is. */
async function findInCatalogue(query: string): Promise<{ track: ItunesTrack; match: 'exact' | 'likely' } | null> {
  const q = norm(query)
  if (q.length < 2) return null
  const data = await getJson<{ results: ItunesTrack[] }>(
    `https://itunes.apple.com/search?${new URLSearchParams({ term: query.replace(/\s+-\s+/g, ' '), media: 'music', entity: 'song', limit: '15' })}`,
  )
  const words = new Set(q.split(' '))
  let best: { track: ItunesTrack; match: 'exact' | 'likely'; score: number } | null = null
  for (const t of data?.results ?? []) {
    if (t.kind && t.kind !== 'song') continue
    const title = coreTitle(t.trackName)
    // Any of the credited artists ("A & B", "A, B") named in the query counts.
    const artists = t.artistName.split(/,|&| and | x | feat\.? | ft\.? /i).map(norm).filter(Boolean)
    const hasTitle = !!title && (` ${q} `.includes(` ${title} `))
    const hasArtist = artists.some((a) => ` ${q} `.includes(` ${a} `))
    if (!hasTitle) continue
    // Words of the query the match doesn't explain: fewer is better.
    const explained = new Set([...title.split(' '), ...artists.flatMap((a) => a.split(' '))])
    const extra = [...words].filter((w) => !explained.has(w)).length
    const match = hasArtist ? 'exact' : q === title ? 'likely' : null
    if (!match) continue
    const score = (match === 'exact' ? 100 : 50) - extra
    if (!best || score > best.score) best = { track: t, match, score }
  }
  return best && { track: best.track, match: best.match }
}

type GeniusSong = {
  id: number
  url: string
  song_art_image_url?: string
  release_date?: string | null
  album?: { name: string } | null
  primary_artist: { name: string }
  title: string
  description?: { plain?: string }
  producer_artists?: { name: string }[]
  writer_artists?: { name: string }[]
  song_relationships?: { relationship_type: string; songs: { title: string; url: string; primary_artist: { name: string } }[] }[]
}

async function fromGenius(title: string, artist: string) {
  const token = process.env.GENIUS_ACCESS_TOKEN
  if (!token) return null
  const auth = { Authorization: `Bearer ${token}` }
  const search = await getJson<{ response: { hits: { type: string; result: GeniusSong }[] } }>(
    `https://api.genius.com/search?${new URLSearchParams({ q: `${artist} ${title}` })}`,
    auth,
  )
  const want = coreTitle(title)
  const artistN = norm(artist)
  const hit = search?.response.hits
    .filter((h) => h.type === 'song')
    .map((h) => h.result)
    .find((s) => coreTitle(s.title) === want && (norm(s.primary_artist.name).includes(artistN) || artistN.includes(norm(s.primary_artist.name))))
  if (!hit) return null
  const full = await getJson<{ response: { song: GeniusSong } }>(`https://api.genius.com/songs/${hit.id}?text_format=plain`, auth)
  const song = full?.response.song ?? hit
  const rel = (type: string): SongRef[] =>
    (song.song_relationships?.find((r) => r.relationship_type === type)?.songs ?? [])
      .slice(0, 8)
      .map((s) => ({ title: s.title, artist: s.primary_artist.name, url: s.url }))
  const text = song.description?.plain?.trim()
  return {
    title: song.title,
    artist: song.primary_artist.name,
    art: song.song_art_image_url ?? null,
    released: song.release_date ?? null,
    album: song.album?.name ?? null,
    url: song.url,
    about: text && text !== '?' ? text : null,
    producers: (song.producer_artists ?? []).map((a) => a.name).slice(0, 8),
    writers: (song.writer_artists ?? []).map((a) => a.name).slice(0, 8),
    samples: rel('samples'),
    sampledIn: rel('sampled_in'),
  }
}

/** Wikipedia's lead paragraph about the song, when there is an article for it. */
async function fromWikipedia(title: string, artist: string) {
  const name = title.replace(/\s*[([].*?[)\]]/g, '').trim() // without "(feat. …)"
  const lead = artist.split(/,|&| and | feat/i)[0]?.trim() || artist
  // Wikipedia's naming conventions for song articles, most specific first. (The
  // page summary endpoint, unlike search, isn't rate limited for anonymous clients.)
  for (const page of [`${name} (${lead} song)`, `${name} (song)`, name]) {
    const summary = await getJson<{ type: string; extract?: string; content_urls?: { desktop: { page: string } } }>(
      `https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(page.replace(/ /g, '_'))}`,
    )
    if (!summary?.extract || summary.type !== 'standard') continue
    // About this artist's song, not a namesake (or a film of the same name).
    const text = norm(summary.extract)
    if (!text.includes(norm(lead)) || !/\b(song|single|track|recorded)\b/.test(text)) continue
    return { text: summary.extract, url: summary.content_urls?.desktop.page ?? `https://en.wikipedia.org/wiki/${encodeURIComponent(page)}` }
  }
  return null
}

const cache = new Map<string, { at: number; value: SongInfo | null }>()
const CACHE_MS = 6 * 60 * 60 * 1000

/** Identify a song from its file name (or a typed "artist - title") and gather what's known about it. */
export async function songInfo(nameOrQuery: string): Promise<SongInfo | null> {
  const query = cleanName(nameOrQuery)
  const key = norm(query)
  const hit = cache.get(key)
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.value

  const found = await findInCatalogue(query)
  let value: SongInfo | null = null
  if (found) {
    const { track, match } = found
    const artist = track.artistName
    const title = track.trackName
    const genius = await fromGenius(title, artist)
    const wiki = genius?.about ? null : await fromWikipedia(title, artist)
    value = {
      title,
      artist,
      album: track.collectionName ?? null,
      released: track.releaseDate ?? null,
      genre: track.primaryGenreName ?? null,
      artwork: track.artworkUrl100?.replace(/100x100bb/, '600x600bb') ?? null,
      appleUrl: track.trackViewUrl ?? null,
      match,
      about: genius?.about
        ? { text: genius.about, source: 'Genius', url: genius.url }
        : wiki
          ? { text: wiki.text, source: 'Wikipedia', url: wiki.url }
          : null,
      geniusUrl: genius?.url ?? null,
      producers: genius?.producers ?? [],
      writers: genius?.writers ?? [],
      samples: genius?.samples ?? [],
      sampledIn: genius?.sampledIn ?? [],
    }
  } else {
    // Not in the catalogue (a mixtape, a leak, a SoundCloud upload): an
    // "Artist - Title" name can still be confirmed by Genius or Wikipedia.
    const [artist, title] = query.split(/\s+[-–—]\s+/)
    if (artist && title) {
      const genius = await fromGenius(title, artist)
      const wiki = genius?.about ? null : await fromWikipedia(title, artist)
      if (genius || wiki) {
        value = {
          title: genius?.title ?? title,
          artist: genius?.artist ?? artist,
          album: genius?.album ?? null,
          released: genius?.released ?? null,
          genre: null,
          artwork: genius?.art ?? null,
          appleUrl: null,
          match: 'exact',
          about: genius?.about
            ? { text: genius.about, source: 'Genius', url: genius.url }
            : wiki
              ? { text: wiki.text, source: 'Wikipedia', url: wiki.url }
              : null,
          geniusUrl: genius?.url ?? null,
          producers: genius?.producers ?? [],
          writers: genius?.writers ?? [],
          samples: genius?.samples ?? [],
          sampledIn: genius?.sampledIn ?? [],
        }
      }
    }
  }
  if (value) cache.set(key, { at: Date.now(), value }) // a miss may be a network hiccup: ask again next time
  if (cache.size > 300) cache.delete(cache.keys().next().value!)
  return value
}

/** The app's genre for a catalogue genre, or null when it isn't one of them. */
export function appGenre(catalogue: string | null): 'HIP_HOP' | 'RNB' | 'LOFI' | 'POP' | 'ELECTRONIC' | null {
  if (!catalogue) return null
  const g = catalogue.toLowerCase()
  if (/lo-?fi/.test(g)) return 'LOFI'
  if (/hip.?hop|\brap\b|trap|drill|grime/.test(g)) return 'HIP_HOP'
  if (/r&b|rnb|soul|funk/.test(g)) return 'RNB'
  if (/dance|electro|house|techno|trance|dubstep|edm|drum ?(&|and|n) ?bass|garage|ambient/.test(g)) return 'ELECTRONIC'
  if (/pop/.test(g)) return 'POP'
  return null
}
