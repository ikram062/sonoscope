import { spawn, type ChildProcess } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdir, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { PYTHON, acquireHeavyJob, isPythonReady as scriptReady, killTree, pythonScript, releaseHeavyJob } from './heavy-job.js'
import { STEM_NAMES } from './stems.services.js'

// Runs the full analysis (stems/analyze.py: separate stems, find the best loop,
// cut it) as a background job. Same lifecycle as the stems service: jobs live
// in memory and their files in the OS temp dir, and both are dropped on
// DELETE, after JOB_TTL_MS, or when the server restarts.

const SCRIPT = pythonScript('analyze.py')
// One folder per port, so a second server (e.g. a test instance) never wipes this one's jobs.
const WORK_ROOT = path.join(os.tmpdir(), `sonoscope-analyze-${process.env.PORT ?? '3000'}`)
const JOB_TTL_MS = 60 * 60 * 1000

export const GENRES = ['ROCK', 'HIP_HOP', 'RNB', 'LOFI', 'POP', 'JAZZ', 'ELECTRONIC', 'OTHER'] as const
export type Genre = (typeof GENRES)[number]

/** Accept Prisma enum values (HIP_HOP) and UI labels (Hip-Hop, R&B, Lo-Fi), like find_loop.py. */
export function normalizeGenre(input: string): Genre | null {
  let key = input.trim().toUpperCase().replaceAll('&', 'N').replaceAll('-', '_').replaceAll(' ', '_')
  key = ({ R_N_B: 'RNB', RN_B: 'RNB', LO_FI: 'LOFI', HIPHOP: 'HIP_HOP' } as Record<string, string>)[key] ?? key
  return (GENRES as readonly string[]).includes(key) ? (key as Genre) : null
}

export type JobStatus = 'running' | 'done' | 'error'

/** find_loop()'s result, as analyze.py prints it (see stems/README.md). */
type LoopResult = {
  bpm: number
  key: string
  genre: Genre
  duration: number
  best: Record<string, unknown>
  candidates: Record<string, unknown>[]
  files?: unknown
}

type Job = {
  id: string
  /** Who started it: only they can cancel it. null: a free trial, not signed in. */
  userId: string | null
  status: JobStatus
  stage: string
  stageLabel: string
  fileName: string
  genre: Genre
  clipSeconds: number | null
  device: string
  startedAt: number
  finishedAt?: number
  dir: string
  proc: ChildProcess | null
  runtimeSeconds?: number
  result?: LoopResult
  error?: { type: string; message: string }
  rescoring: boolean
  expiry: NodeJS.Timeout
}

const jobs = new Map<string, Job>()

export function isPythonReady() {
  return scriptReady(SCRIPT)
}

export async function resetWorkDir() {
  await rm(WORK_ROOT, { recursive: true, force: true })
}

export async function startJob(opts: {
  userId: string | null
  data: Buffer
  fileName: string
  genre: Genre
  clipSeconds: number | null
  device: string
  /** Called once when the job ends: true if it finished with a result. */
  onEnd?: (ok: boolean) => void
}): Promise<Job> {
  const id = randomUUID()
  acquireHeavyJob(id) // throws HeavyJobBusyError if a separation or analysis is running
  const dir = path.join(WORK_ROOT, id)
  const ext = path.extname(opts.fileName).toLowerCase().replace(/[^.a-z0-9]/g, '')
  const input = path.join(dir, `input${ext}`)
  try {
    await mkdir(dir, { recursive: true })
    await writeFile(input, opts.data)
  } catch (err) {
    releaseHeavyJob(id)
    throw err
  }

  const args = [SCRIPT, input, '--genre', opts.genre, '--out', path.join(dir, 'out'), '--device', opts.device, '--json']
  if (opts.clipSeconds) args.push('--clip', String(opts.clipSeconds))

  const job: Job = {
    id,
    userId: opts.userId,
    status: 'running',
    stage: 'queued',
    stageLabel: 'Starting',
    fileName: opts.fileName,
    genre: opts.genre,
    clipSeconds: opts.clipSeconds,
    device: opts.device,
    startedAt: Date.now(),
    dir,
    proc: null,
    rescoring: false,
    expiry: setTimeout(() => void deleteJob(id), JOB_TTL_MS),
  }
  jobs.set(id, job)

  const proc = spawn(PYTHON, args, { stdio: ['ignore', 'pipe', 'pipe'] })
  job.proc = proc
  let pending = ''
  let stderr = ''

  // analyze.py prints one JSON object per line as each stage starts.
  const handleLine = (line: string) => {
    if (!line.trim()) return
    let msg: { stage?: string; label?: string; result?: LoopResult; runtime_s?: number; error?: Job['error'] }
    try {
      msg = JSON.parse(line)
    } catch {
      return // not one of ours (e.g. a library printing to stdout)
    }
    if (msg.stage === 'done' && msg.result) {
      job.status = 'done'
      job.stage = 'done'
      job.stageLabel = 'Done'
      job.result = msg.result
      if (msg.runtime_s !== undefined) job.runtimeSeconds = msg.runtime_s
    } else if (msg.stage === 'error') {
      job.status = 'error'
      job.stage = 'error'
      job.stageLabel = 'Failed'
      job.error = msg.error ?? { type: 'Error', message: 'Analysis failed' }
    } else if (msg.stage) {
      job.stage = msg.stage
      job.stageLabel = msg.label ?? msg.stage
    }
  }
  proc.stdout.on('data', (d) => {
    pending += d
    const lines = pending.split('\n')
    pending = lines.pop() ?? ''
    lines.forEach(handleLine)
  })
  proc.stderr.on('data', (d) => (stderr = (stderr + d).slice(-8000)))
  let ended = false
  const end = () => {
    if (ended) return
    ended = true
    opts.onEnd?.(job.status === 'done')
  }
  proc.on('error', (err) => {
    releaseHeavyJob(id)
    job.status = 'error'
    job.error = { type: 'SpawnError', message: `Could not start ${PYTHON}: ${err.message}` }
    end()
  })
  proc.on('close', () => {
    releaseHeavyJob(id)
    handleLine(pending)
    job.proc = null
    job.finishedAt = Date.now()
    // The user's upload isn't needed once the job has ended, either way.
    void rm(input, { force: true })
    if (job.status === 'running') {
      job.status = 'error'
      job.stage = 'error'
      job.stageLabel = 'Failed'
      job.error = {
        type: 'CrashError',
        message: stderr.trim().split('\n').slice(-5).join('\n') || 'analyze.py exited without a result',
      }
    }
    end()
  })

  return job
}

export function getJob(id: string) {
  return jobs.get(id)
}

const FILE_NAMES = new Set(['loop', 'mix', ...STEM_NAMES, ...STEM_NAMES.map((s) => `loop_${s}`)])

/** Absolute path of one of a finished job's WAVs, or null. */
export function filePath(id: string, name: string) {
  const job = jobs.get(id)
  if (job?.status !== 'done' || !FILE_NAMES.has(name)) return null
  return path.join(job.dir, 'out', `${name}.wav`)
}

/** Public view of a job; file paths become URLs under /api/analyze. */
export function describeJob(job: Job) {
  const url = (name: string) => `/api/analyze/${job.id}/${name}.wav`
  let result: Omit<LoopResult, 'files'> | null = null
  if (job.result) {
    const { files: _paths, ...rest } = job.result // never expose server paths
    result = rest
  }
  return {
    id: job.id,
    status: job.status,
    stage: job.stage,
    stageLabel: job.stageLabel,
    fileName: job.fileName,
    genre: job.genre,
    clipSeconds: job.clipSeconds,
    device: job.device,
    elapsedSeconds: ((job.finishedAt ?? Date.now()) - job.startedAt) / 1000,
    runtimeSeconds: job.runtimeSeconds ?? null,
    result,
    files:
      job.status === 'done'
        ? {
            loop: url('loop'),
            mix: url('mix'),
            stems: Object.fromEntries(STEM_NAMES.map((s) => [s, url(s)])),
            loopStems: Object.fromEntries(STEM_NAMES.map((s) => [s, url(`loop_${s}`)])),
          }
        : null,
    rescoring: job.rescoring,
    error: job.error ?? null,
  }
}

export class RescoreError extends Error {
  constructor(
    readonly type: string,
    message: string,
  ) {
    super(message)
  }
}

/**
 * Re-pick a finished job's loop for another genre (analyze.py --rescore).
 * Reuses the separated stems, so it takes seconds, not a minute, and doesn't
 * need the heavy-job lock. Replaces the job's result and loop files.
 */
export function rescoreJob(id: string, genre: Genre): Promise<Job> {
  const job = jobs.get(id)
  if (!job) return Promise.reject(new RescoreError('NotFound', 'Job not found (it may have expired).'))
  if (job.status !== 'done') return Promise.reject(new RescoreError('NotReady', 'The analysis has not finished.'))
  if (job.rescoring) return Promise.reject(new RescoreError('Busy', 'Already re-scoring this song.'))
  job.rescoring = true

  return new Promise((resolve, reject) => {
    const proc = spawn(PYTHON, [SCRIPT, '--rescore', path.join(job.dir, 'out'), '--genre', genre, '--json'], {
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    let stdout = ''
    let stderr = ''
    proc.stdout.on('data', (d) => (stdout += d))
    proc.stderr.on('data', (d) => (stderr = (stderr + d).slice(-8000)))
    proc.on('error', (err) => {
      job.rescoring = false
      reject(new RescoreError('SpawnError', err.message))
    })
    proc.on('close', () => {
      job.rescoring = false
      const last = stdout.trim().split('\n').pop() ?? ''
      try {
        const msg = JSON.parse(last)
        if (msg.stage === 'done' && msg.result) {
          job.result = msg.result
          job.genre = genre
          resolve(job)
          return
        }
        reject(new RescoreError(msg.error?.type ?? 'Error', msg.error?.message ?? 'Re-scoring failed'))
      } catch {
        reject(new RescoreError('CrashError', stderr.trim().split('\n').slice(-5).join('\n') || 'Re-scoring failed'))
      }
    })
  })
}

/** Stop every running job (server shutdown). analyze.py cleans up its own output on SIGTERM. */
export function stopAllJobs() {
  for (const job of jobs.values()) killTree(job.proc)
}

export async function deleteJob(id: string) {
  const job = jobs.get(id)
  if (!job) return false
  jobs.delete(id)
  clearTimeout(job.expiry)
  killTree(job.proc)
  await rm(job.dir, { recursive: true, force: true, maxRetries: 5 })
  return true
}
