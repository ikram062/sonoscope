import { spawn } from 'node:child_process'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import express, { Router } from 'express'
import { optionalAuth } from '../middlewares/requireAuth.middleware'
import { PYTHON, isPythonReady, pythonScript } from '../services/heavy-job.js'
import { appGenre, songInfo } from '../services/songinfo.services.js'
import { ApiResponse } from '../utils/apiResponse'
import { currentPlan } from '../services/billing.services.js'
import { planInfo } from '../config/plans.js'

// About the song being sampled.
//
// GET  /api/song?q=<file name or "artist - title">   what's known about it (or null). Its story,
//      credits and sample history come with a paid plan; on Free, `locked` says what's there.
// POST /api/song/bpm-key                             tempo and key (the free finder; see below)
// POST /api/song/genre?name=<file name>               its genre; body: a short WAV
//      of excerpts (the web app cuts ~30 s). The catalogue's genre when the file
//      name identifies the song; else null, and the person picks it.
//
// The audio model (stems/genre.py, MAEST) is licensed CC BY-NC-SA 4.0: no commercial use.
// It runs only with SONOSCOPE_GENRE_MODEL=maest (research or local development).

const router = Router()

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
function runJson<T>(script: string, file: string, timeoutMs: number, what: string): Promise<T> {
  return new Promise((resolve, reject) => {
    const proc = spawn(PYTHON, [script, file, '--json'], { stdio: ['ignore', 'pipe', 'pipe'] })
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
    running++
    const dir = await mkdtemp(path.join(os.tmpdir(), 'sonoscope-genre-'))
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

export default router
