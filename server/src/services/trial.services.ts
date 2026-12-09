// One free analysis without an account, so a visitor hears what Sonoscope finds before
// signing up. Kept in memory (like the jobs themselves): a restart forgets who tried.
//
// A visitor is known by their IP and by the trial id the web app keeps in localStorage;
// either one having used its trial in the last TRIAL_WINDOW_H hours blocks another.
// TRIAL_HOURLY_CAP bounds trials from everyone together, since each one costs a separation.

const WINDOW_MS = Number(process.env.TRIAL_WINDOW_H ?? 24) * 3_600_000
const HOURLY_CAP = Number(process.env.TRIAL_HOURLY_CAP ?? 30)
const ENABLED = process.env.TRIAL_ENABLED !== 'false'

const used = new Map<string, number>() // "ip:<addr>" | "id:<trial id>" -> when
let recent: number[] = []

export class TrialError extends Error {
  constructor(
    readonly type: 'SignUpRequired' | 'TrialsBusy',
    message: string,
  ) {
    super(message)
  }
}

function prune(now: number) {
  for (const [k, at] of used) if (now - at > WINDOW_MS) used.delete(k)
  recent = recent.filter((at) => now - at < 3_600_000)
}

const keys = (ip: string, trialId: string | undefined) =>
  [`ip:${ip}`, ...(trialId && /^[\w-]{8,64}$/.test(trialId) ? [`id:${trialId}`] : [])]

/** Throws TrialError when this visitor can't start a free analysis now. */
export function assertTrial(ip: string, trialId: string | undefined) {
  const now = Date.now()
  prune(now)
  if (!ENABLED || keys(ip, trialId).some((k) => used.has(k)))
    throw new TrialError('SignUpRequired', 'You have used your free analysis. Create a free account to keep going.')
  if (recent.length >= HOURLY_CAP)
    throw new TrialError('TrialsBusy', 'Free analyses are busy right now. Create a free account to skip the queue.')
}

/** Marks the trial as used. Call once the analysis has started. */
export function useTrial(ip: string, trialId: string | undefined) {
  const now = Date.now()
  for (const k of keys(ip, trialId)) used.set(k, now)
  recent.push(now)
}

/** Gives the trial back (the analysis failed), so a crash doesn't cost the visitor their try. */
export function refundTrial(ip: string, trialId: string | undefined) {
  for (const k of keys(ip, trialId)) used.delete(k)
}
