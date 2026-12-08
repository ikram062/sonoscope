import { spawn } from 'node:child_process'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import express, { Router } from 'express'
import { requireAuth } from '../middlewares/requireAuth.middleware'
import { PYTHON, isPythonReady, pythonScript } from '../services/heavy-job.js'
import { appGenre, songInfo } from '../services/songinfo.services.js'
import { ApiResponse } from '../utils/apiResponse'
import { currentPlan } from '../services/billing.services.js'
import { planInfo } from '../config/plans.js'

// About the song being sampled.
//
// GET  /api/song?q=<file name or "artist - title">   what's known about it (or null). Its story,
//      credits and sample history come with a paid plan; on Free, `locked` says what's there.
// POST /api/song/genre?name=<file name>               its genre; body: a short WAV
//      of excerpts (the web app cuts ~30 s). The catalogue's genre when the file
//      name identifies the song, else the audio's (stems/genre.py, MAEST).

const router = Router()
router.use(requireAuth)

router.get('/', async (req, res) => {
  const q = String(req.query.q ?? '').slice(0, 300)
  if (!q.trim()) {
    ApiResponse.badRequest(res, 'Give a file name or a song to look up (q).')
    return
  }
  const song = await songInfo(q)
  if (!song || planInfo(await currentPlan(req.user!)).features.songStory) {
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

function audioGenre(file: string): Promise<AudioGenre> {
  return new Promise((resolve, reject) => {
    const proc = spawn(PYTHON, [GENRE_SCRIPT, file, '--json'], { stdio: ['ignore', 'pipe', 'pipe'] })
    let out = ''
    proc.stdout.on('data', (d) => (out += d))
    proc.stderr.resume()
    const timer = setTimeout(() => proc.kill('SIGKILL'), GENRE_TIMEOUT_MS)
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
        reject(new Error('The genre model gave no answer'))
      }
    })
  })
}

router.post('/genre', express.raw({ type: () => true, limit: '16mb' }), async (req, res) => {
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
  if (Buffer.isBuffer(body) && body.length >= 1000 && isPythonReady(GENRE_SCRIPT) && running < 2) {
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

export default router
