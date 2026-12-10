import { spawn } from 'node:child_process'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import express, { Router } from 'express'
import { optionalAuth } from '../middlewares/requireAuth.middleware'
import { PYTHON, isPythonReady, pythonScript } from '../services/heavy-job.js'
import { appGenre, songInfo } from '../services/songinfo.services.js'
import { getLyrics, searchSongs } from '../services/lyrics.services.js'
import { ApiResponse } from '../utils/apiResponse'
import { currentPlan } from '../services/billing.services.js'
import { planInfo } from '../config/plans.js'

// About the song being sampled.
//
// GET  /api/song?q=<file name or "artist - title">   what's known about it (or null). Its story,
//      credits and sample history come with a paid plan; on Free, `locked` says what's there.
// GET  /api/song/search?q=<text>                     songs from the catalogue, with 30 s previews
// GET  /api/song/lyrics?title=&artist=&duration=     lyrics, time-synced when known (LRCLIB)
// GET  /api/song/preview-sync?preview=&title=&artist=&duration=   where the 30 s preview sits in the
//      song, so its lyrics can follow it (stems/preview_sync.py)
// POST /api/song/bpm-key                             tempo and key (the free finder; see below)
// GET  /api/song/preview-bpm-key?preview=&title=&artist=   tempo and key of a catalogue preview,
//      for the song page (see below)
// POST /api/song/genre?name=<file name>               its genre; body: a short WAV
//      of excerpts (the web app cuts ~30 s). The catalogue's genre when the file
//      name identifies the song; else null, and the person picks it.
//
// The audio model (stems/genre.py, MAEST) is licensed CC BY-NC-SA 4.0: no commercial use.
// It runs only with SONOSCOPE_GENRE_MODEL=maest (research or local development).

const router = Router()

// Open to everyone, so limited per visitor: a few lookups per second is plenty for typing.
const lookups = new Map<string, number[]>()
/** Per visitor and per kind of lookup: typing in search mustn't use up the lyrics sync. */
function tooMany(req: express.Request, kind: string, perMinute: number) {
  const ip = `${kind}|${req.ip ?? req.socket.remoteAddress ?? 'unknown'}`
  const now = Date.now()
  const hits = (lookups.get(ip) ?? []).filter((at) => now - at < 60_000)
  hits.push(now)
  lookups.set(ip, hits)
  if (lookups.size > 10_000) lookups.clear()
  return hits.length > perMinute
}

router.get('/search', async (req, res) => {
  if (tooMany(req, 'search', 120)) {
    res.status(429).json({ error: { type: 'RateLimited', message: 'Slow down a little.' } })
    return
  }
  const q = String(req.query.q ?? '').slice(0, 120).trim()
  ApiResponse.success(res, { songs: q.length >= 2 ? await searchSongs(q) : [] })
})

router.get('/lyrics', async (req, res) => {
  if (tooMany(req, 'lyrics', 60)) {
    res.status(429).json({ error: { type: 'RateLimited', message: 'Slow down a little.' } })
    return
  }
  const title = String(req.query.title ?? '').slice(0, 200).trim()
  const artist = String(req.query.artist ?? '').slice(0, 200).trim()
  const duration = Number(req.query.duration) || undefined
  if (!title || !artist) {
    ApiResponse.badRequest(res, 'Give the song (title) and the artist.')
    return
  }
  ApiResponse.success(res, { lyrics: await getLyrics(title, artist, duration) })
})

// Where a catalogue preview sits in its song: the preview's words are transcribed and
// found in the timed lyrics (stems/preview_sync.py, ~2-8 s). Cached per preview.
const SYNC_SCRIPT = pythonScript('preview_sync.py')
const PREVIEW_HOSTS = /^https:\/\/[a-z0-9-]+\.(itunes\.apple\.com|mzstatic\.com)\//
const syncCache = new Map<string, { offset: number | null }>()
const syncInflight = new Map<string, Promise<{ offset: number | null }>>()

/** A catalogue preview (AAC, ~1 MB) saved into `dir`. */
async function downloadPreview(preview: string, dir: string) {
  const res = await fetch(preview, { signal: AbortSignal.timeout(15_000) })
  if (!res.ok) throw new Error(`preview: HTTP ${res.status}`)
  const audio = Buffer.from(await res.arrayBuffer())
  if (audio.length > 5 * 1024 * 1024) throw new Error('preview too large')
  const file = path.join(dir, 'preview.m4a')
  await writeFile(file, audio)
  return file
}

function previewOffset(preview: string, lines: { start: number; text: string; words?: { start: number }[] }[]) {
  const hit = syncCache.get(preview)
  if (hit) return Promise.resolve(hit)
  let job = syncInflight.get(preview)
  if (job) return job
  job = (async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'sonoscope-sync-'))
    try {
      const file = await downloadPreview(preview, dir)
      const lyricsFile = path.join(dir, 'lyrics.json')
      await writeFile(lyricsFile, JSON.stringify({ lines }))
      const r = await runJson<{ offset: number | null }>(SYNC_SCRIPT, file, 90_000, 'Lyrics sync', [lyricsFile])
      const value = { offset: r.offset }
      syncCache.set(preview, value)
      if (syncCache.size > 2000) syncCache.delete(syncCache.keys().next().value!)
      return value
    } finally {
      syncInflight.delete(preview)
      void rm(dir, { recursive: true, force: true })
    }
  })()
  syncInflight.set(preview, job)
  return job
}

router.get('/preview-sync', async (req, res) => {
  const preview = String(req.query.preview ?? '')
  const title = String(req.query.title ?? '').slice(0, 200).trim()
  const artist = String(req.query.artist ?? '').slice(0, 200).trim()
  const duration = Number(req.query.duration) || undefined
  if (!PREVIEW_HOSTS.test(preview) || !title || !artist) {
    ApiResponse.badRequest(res, 'Give a catalogue preview URL, the title and the artist.')
    return
  }
  if (!isPythonReady(SYNC_SCRIPT)) {
    ApiResponse.success(res, { offset: null })
    return
  }
  const lyrics = await getLyrics(title, artist, duration)
  // Word timings too, when the lyrics have them: they pin each heard word exactly.
  const lines = lyrics?.lines
    ?.filter((l) => l.text)
    .map((l) => ({ start: l.start, text: l.text, ...(l.words?.length ? { words: l.words.map((w) => ({ start: w.start })) } : {}) }))
  if (!lines || lines.length < 3) {
    ApiResponse.success(res, { offset: null })
    return
  }
  // Only real work counts toward the limit: a song already synced answers from the cache.
  if (!syncCache.has(preview) && !syncInflight.has(preview) && tooMany(req, 'sync', 15)) {
    res.status(429).json({ error: { type: 'RateLimited', message: 'Slow down a little.' } })
    return
  }
  try {
    ApiResponse.success(res, await previewOffset(preview, lines))
  } catch {
    ApiResponse.success(res, { offset: null })
  }
})

// Visitors (the free analysis) get the Free plan's answer.
router.get('/', optionalAuth, async (req, res) => {
  const q = String(req.query.q ?? '').slice(0, 300)
  if (!q.trim()) {
    ApiResponse.badRequest(res, 'Give a file name or a song to look up (q).')
    return
  }
  const song = await songInfo(q)
  if (!song || (req.user && planInfo(await currentPlan(req.user)).features.songStory)) {
    ApiResponse.success(res, { song })
    return
  }
  ApiResponse.success(res, {
    song: {
      ...song,
      about: null,
      producers: [],
      writers: [],
      samples: [],
      sampledIn: [],
      locked: {
        story: !!song.about,
        credits: song.producers.length + song.writers.length,
        samples: song.samples.length + song.sampledIn.length,
      },
    },
  })
})

const GENRE_SCRIPT = pythonScript('genre.py')
const AUDIO_GENRE = process.env.SONOSCOPE_GENRE_MODEL === 'maest'
const GENRE_TIMEOUT_MS = 120_000 // the first run downloads the model (~350 MB)
let running = 0

type AudioGenre = {
  genre: string
  sound: string
  confidence: number
  sure: boolean
  styles: { style: string; family: string; score: number }[]
  scores: Record<string, number>
}

/** Runs a stems/ script on a file and resolves its one JSON line (rejects on {"error"}). */
function runJson<T>(script: string, file: string, timeoutMs: number, what: string, extra: string[] = []): Promise<T> {
  return new Promise((resolve, reject) => {
    const proc = spawn(PYTHON, [script, file, ...extra, '--json'], { stdio: ['ignore', 'pipe', 'pipe'] })
    let out = ''
    proc.stdout.on('data', (d) => (out += d))
    proc.stderr.resume()
    const timer = setTimeout(() => proc.kill('SIGKILL'), timeoutMs)
    proc.on('error', (err) => {
      clearTimeout(timer)
      reject(err)
    })
    proc.on('close', () => {
      clearTimeout(timer)
      try {
        const line = out.trim().split('\n').pop() ?? ''
        const parsed = JSON.parse(line)
        if (parsed.error) reject(new Error(parsed.error.message))
        else resolve(parsed)
      } catch {
        reject(new Error(`${what} gave no answer`))
      }
    })
  })
}

const audioGenre = (file: string) => runJson<AudioGenre>(GENRE_SCRIPT, file, GENRE_TIMEOUT_MS, 'The genre model')

router.post('/genre', optionalAuth, express.raw({ type: () => true, limit: '16mb' }), async (req, res) => {
  const name = String(req.query.name ?? '').slice(0, 300)
  const song = name ? await songInfo(name) : null
  const known = song?.match === 'exact' ? song : null
  const ref = known ? { title: known.title, artist: known.artist } : undefined
  // The catalogue's answer: what the label files the song under.
  const catalogue = known?.genre
    ? { genre: appGenre(known.genre) ?? 'OTHER', source: 'catalogue', label: known.genre, song: ref }
    : null

  // How it sounds wins when the model is sure: catalogues file most songs as "Pop".
  const body = req.body as Buffer
  if (AUDIO_GENRE && Buffer.isBuffer(body) && body.length >= 1000 && isPythonReady(GENRE_SCRIPT) && running < 2) {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'sonoscope-genre-'))
    running++
    try {
      const file = path.join(dir, 'excerpts.wav')
      await writeFile(file, body)
      const g = await audioGenre(file)
      if (g.sure || !catalogue) {
        ApiResponse.success(res, {
          genre: g.sure ? g.genre : null,
          guess: g.genre,
          source: 'audio',
          label: g.sound,
          confidence: g.confidence,
          styles: g.styles,
          scores: g.scores,
          catalogue: known?.genre ?? null,
          song: ref,
        })
        return
      }
    } catch {
      // fall back to the catalogue below
    } finally {
      running--
      void rm(dir, { recursive: true, force: true })
    }
  }
  ApiResponse.success(res, catalogue ?? { genre: null, source: null })
})

// POST /api/song/bpm-key   body: a WAV of the song (the web app sends mono 22.05 kHz, up to 4 min).
// The free BPM and key finder: open to everyone, so it is rate limited per visitor.
// Tempo and key from the mix alone (stems/bpm_key.py): a few seconds, no separation.
const BPM_KEY_SCRIPT = pythonScript('bpm_key.py')
const BPM_KEY_PER_HOUR = Number(process.env.BPM_KEY_PER_HOUR ?? 20)
const bpmKeyHits = new Map<string, number[]>()
let bpmKeyRunning = 0

export type BpmKey = {
  bpm: number | null
  clarity: number
  half: number | null
  double: number | null
  key: string | null
  camelot: string | null
  keyConfidence: number
  altKey: string | null
  altCamelot: string | null
  seconds: number
}

router.post('/bpm-key', express.raw({ type: () => true, limit: '16mb' }), async (req, res) => {
  const ip = req.ip ?? req.socket.remoteAddress ?? 'unknown'
  const now = Date.now()
  const hits = (bpmKeyHits.get(ip) ?? []).filter((at) => now - at < 3_600_000)
  if (hits.length >= BPM_KEY_PER_HOUR) {
    res.status(429).json({ error: { type: 'RateLimited', message: 'That is a lot of songs. Try again in a little while.' } })
    return
  }
  const body = req.body as Buffer
  if (!Buffer.isBuffer(body) || body.length < 1000) {
    ApiResponse.badRequest(res, 'Send the song as a WAV body.')
    return
  }
  if (!isPythonReady(BPM_KEY_SCRIPT)) {
    res.status(503).json({ error: { type: 'NotInstalled', message: 'Analyzer not installed. See stems/README.md.' } })
    return
  }
  if (bpmKeyRunning >= 3) {
    res.status(409).json({ error: { type: 'Busy', message: 'The finder is busy. Try again in a few seconds.' } })
    return
  }
  bpmKeyRunning++
  hits.push(now)
  bpmKeyHits.set(ip, hits)
  if (bpmKeyHits.size > 10_000) bpmKeyHits.clear() // bound memory; worst case a few extra runs
  const dir = await mkdtemp(path.join(os.tmpdir(), 'sonoscope-bpmkey-'))
  try {
    const file = path.join(dir, 'song.wav')
    await writeFile(file, body)
    ApiResponse.success(res, await runJson<BpmKey>(BPM_KEY_SCRIPT, file, 60_000, 'The BPM and key finder'))
  } catch (err) {
    res.status(422).json({ error: { type: 'Unreadable', message: (err as Error).message } })
  } finally {
    bpmKeyRunning--
    void rm(dir, { recursive: true, force: true })
  }
})

// Tempo and key on the song page: bpm_key.py on the 30 s catalogue preview (~4 s), cached
// per preview. A clip that short sometimes locks onto half or two-thirds of the beat; with
// DEEZER_TEMPO=1 the tempo is checked against Deezer's catalogue (whole-song, measured),
// whose own octave is kept unless the preview agrees with half or double it. Off by
// default: Deezer's API terms don't clearly allow commercial use.
export type PreviewBpmKey = {
  bpm: number | null
  half: number | null
  double: number | null
  tempoFrom: 'preview' | 'catalogue'
  key: string | null
  camelot: string | null
  keyConfidence: number
  altKey: string | null
  altCamelot: string | null
}
const DEEZER_TEMPO = process.env.DEEZER_TEMPO === '1'
const tempoCache = new Map<string, PreviewBpmKey>()
const tempoInflight = new Map<string, Promise<PreviewBpmKey>>()
const tempoWaiting: (() => void)[] = []
let tempoRunning = 0

/** At most two previews analysed at once; the rest wait their turn (each takes ~4 s). */
async function inTurn<T>(fn: () => Promise<T>) {
  while (tempoRunning >= 2) await new Promise<void>((resolve) => tempoWaiting.push(resolve))
  tempoRunning++
  try {
    return await fn()
  } finally {
    tempoRunning--
    tempoWaiting.shift()?.()
  }
}

/** Deezer's tempo for the song, or null (unknown, 0, or no match). */
async function deezerTempo(title: string, artist: string) {
  const clean = (v: string) => v.replace(/\s*[([].*?[)\]]/g, '').replace(/"/g, '').trim()
  try {
    const q = `artist:"${clean(artist)}" track:"${clean(title)}"`
    const found = await fetch(`https://api.deezer.com/search?limit=1&q=${encodeURIComponent(q)}`, {
      signal: AbortSignal.timeout(5_000),
    }).then((r) => r.json() as Promise<{ data?: { id: number }[] }>)
    const id = found.data?.[0]?.id
    if (!id) return null
    const track = await fetch(`https://api.deezer.com/track/${id}`, { signal: AbortSignal.timeout(5_000) }).then(
      (r) => r.json() as Promise<{ bpm?: number }>,
    )
    return track.bpm && track.bpm > 30 ? track.bpm : null
  } catch {
    return null
  }
}

function previewBpmKey(preview: string, title: string, artist: string) {
  const hit = tempoCache.get(preview)
  if (hit) return Promise.resolve(hit)
  let job = tempoInflight.get(preview)
  if (job) return job
  job = (async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'sonoscope-tempo-'))
    try {
      const [heard, listed] = await Promise.all([
        inTurn(async () => runJson<BpmKey>(BPM_KEY_SCRIPT, await downloadPreview(preview, dir), 60_000, 'Tempo and key')),
        DEEZER_TEMPO && title && artist ? deezerTempo(title, artist) : Promise.resolve(null),
      ])
      let bpm = heard.bpm ? Math.round(heard.bpm) : null
      let tempoFrom: PreviewBpmKey['tempoFrom'] = 'preview'
      if (listed) {
        const agrees = [listed, listed / 2, listed * 2].find((c) => bpm && Math.abs(Math.log(bpm / c)) < 0.06)
        bpm = Math.round(agrees ?? listed)
        tempoFrom = 'catalogue'
      }
      const value: PreviewBpmKey = {
        bpm,
        half: bpm && bpm / 2 >= 45 ? Math.round(bpm / 2) : null,
        double: bpm && bpm * 2 <= 220 ? Math.round(bpm * 2) : null,
        tempoFrom,
        key: heard.key,
        camelot: heard.camelot,
        keyConfidence: heard.keyConfidence,
        altKey: heard.altKey,
        altCamelot: heard.altCamelot,
      }
      tempoCache.set(preview, value)
      if (tempoCache.size > 2000) tempoCache.delete(tempoCache.keys().next().value!)
      return value
    } finally {
      tempoInflight.delete(preview)
      void rm(dir, { recursive: true, force: true })
    }
  })()
  tempoInflight.set(preview, job)
  return job
}

router.get('/preview-bpm-key', async (req, res) => {
  const preview = String(req.query.preview ?? '')
  const title = String(req.query.title ?? '').slice(0, 200).trim()
  const artist = String(req.query.artist ?? '').slice(0, 200).trim()
  if (!PREVIEW_HOSTS.test(preview)) {
    ApiResponse.badRequest(res, 'Give a catalogue preview URL.')
    return
  }
  if (!isPythonReady(BPM_KEY_SCRIPT)) {
    ApiResponse.success(res, { result: null })
    return
  }
  // Only real work counts toward the limit: a song already measured answers from the cache.
  if (!tempoCache.has(preview) && !tempoInflight.has(preview) && tooMany(req, 'tempo', 20)) {
    res.status(429).json({ error: { type: 'RateLimited', message: 'Slow down a little.' } })
    return
  }
  try {
    ApiResponse.success(res, { result: await previewBpmKey(preview, title, artist) })
  } catch {
    ApiResponse.success(res, { result: null })
  }
})

export default router
