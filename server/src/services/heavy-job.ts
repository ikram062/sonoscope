import { spawn, type ChildProcess } from 'node:child_process'
import { existsSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

// Shared by the stems and analyze services: where the Python tools live, and a
// lock so only one Demucs-heavy job runs at a time (Demucs uses every core;
// two at once just makes both slow).

export const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..')
export const PYTHON =
  process.env.STEMS_PYTHON ??
  (process.platform === 'win32'
    ? path.join(repoRoot, 'stems', '.venv', 'Scripts', 'python.exe')
    : path.join(repoRoot, 'stems', '.venv', 'bin', 'python'))

export function pythonScript(name: string) {
  return path.join(repoRoot, 'stems', name)
}

export function isPythonReady(script: string) {
  return existsSync(PYTHON) && existsSync(script)
}

export class HeavyJobBusyError extends Error {}

let holder: string | null = null

/** Claim the lock for a job, or throw HeavyJobBusyError if another job holds it. */
export function acquireHeavyJob(jobId: string) {
  if (holder !== null) {
    throw new HeavyJobBusyError('Another separation or analysis is running. Wait for it to finish.')
  }
  holder = jobId
}

/** Release the lock if this job holds it. Safe to call more than once. */
export function releaseHeavyJob(jobId: string) {
  if (holder === jobId) holder = null
}

/** Stop a job's Python process and the Demucs it started. */
export function killTree(proc: ChildProcess | null) {
  if (!proc?.pid) return
  // Windows has no SIGTERM: kill the whole tree. Elsewhere the scripts stop Demucs and clean up on SIGTERM.
  if (process.platform === 'win32') spawn('taskkill', ['/pid', String(proc.pid), '/t', '/f'])
  else proc.kill('SIGTERM')
}
