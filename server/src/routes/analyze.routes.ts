import express, { Router } from 'express'
import {
  GENRES,
  RescoreError,
  deleteJob,
  describeJob,
  filePath,
  getJob,
  isPythonReady,
  normalizeGenre,
  rescoreJob,
  startJob,
} from '../services/analyze.services.js'
import { HeavyJobBusyError } from '../services/heavy-job.js'
import { optionalAuth, requireAuth } from '../middlewares/requireAuth.middleware'
import { TrialError, assertTrial, refundTrial, useTrial } from '../services/trial.services.js'
import {
  PlanError,
  assertAllowance,
  assertFeature,
  recordUsage,
  sendPlanError,
  spendCredit,
} from '../services/billing.services.js'

// POST   /api/analyze?genre=HIP_HOP&clip=30&device=auto   body: raw audio bytes, header X-Filename
//        (signed in: counts against the plan's monthly sample finds when it finishes;
//        signed out: the visitor's one free analysis, known by IP and the X-Trial-Id header;
//        past the month's allowance, a bought credit is spent instead; X-Batch: 1 marks
//        a song of batch mode, a Producer feature)
// GET    /api/analyze/:id                                  job status + stage (poll until status !== "running")
// POST   /api/analyze/:id/rescore?genre=RNB                re-pick the loop for another genre (seconds; paid plans)
// GET    /api/analyze/:id/:file.wav                        loop, mix, <stem> or loop_<stem>
// DELETE /api/analyze/:id                                  cancel/remove the job and its files

const router = Router()
const DEVICES = new Set(['auto', 'cpu', 'cuda', 'mps'])
const TRIAL_MAX_BYTES = 30 * 1024 * 1024 // a song, not an album

router.post('/', optionalAuth, express.raw({ type: () => true, limit: '100mb' }), async (req, res) => {
  if (!isPythonReady()) {
    res.status(503).json({
      error: { type: 'NotInstalled', message: 'Analyzer not installed. See stems/README.md (create stems/.venv).' },
    })
    return
  }
  const fileName = decodeURIComponent(req.header('x-filename') ?? '')
  if (!fileName || !Buffer.isBuffer(req.body) || req.body.length === 0) {
    res.status(400).json({ error: { type: 'BadRequest', message: 'Send the audio file as the body with an X-Filename header.' } })
    return
  }
  const genre = normalizeGenre(String(req.query.genre ?? ''))
  if (!genre) {
    res.status(400).json({ error: { type: 'BadRequest', message: `genre must be one of ${GENRES.join(', ')}` } })
    return
  }
  const clip = req.query.clip ? Number(req.query.clip) : null
  if (clip !== null && !(clip > 0)) {
    res.status(400).json({ error: { type: 'BadRequest', message: 'clip must be a positive number of seconds' } })
    return
  }
  const device = String(req.query.device ?? 'auto')
  if (!DEVICES.has(device)) {
    res.status(400).json({ error: { type: 'BadRequest', message: `device must be one of ${[...DEVICES].join(', ')}` } })
    return
  }

  const user = req.user
  const ip = req.ip ?? req.socket.remoteAddress ?? 'unknown'
  const trialId = req.header('x-trial-id') || undefined
  let credit = false
  try {
    if (user) {
      if (req.header('x-batch') === '1') await assertFeature(user, 'batch', 'Batch mode')
      credit = (await assertAllowance(user, 'ANALYSIS')).credit
    } else {
      assertTrial(ip, trialId)
      if (req.body.length > TRIAL_MAX_BYTES) {
        res.status(413).json({ error: { type: 'TooLarge', message: 'The free analysis takes files up to 30 MB. Sign up for larger ones.' } })
        return
      }
    }
    const job = await startJob({
      userId: user?.id ?? null,
      data: req.body,
      fileName,
      genre,
      clipSeconds: clip,
      device,
      onEnd: (ok) => {
        if (user) {
          if (ok && credit) spendCredit(user.id)
          else if (ok) recordUsage(user.id, 'ANALYSIS')
        } else if (!ok) refundTrial(ip, trialId)
      },
    })
    if (!user) useTrial(ip, trialId)
    res.status(202).json({ ...describeJob(job), trial: !user })
  } catch (err) {
    if (err instanceof PlanError) return sendPlanError(res, err)
    if (err instanceof TrialError) {
      res.status(err.type === 'SignUpRequired' ? 401 : 429).json({ error: { type: err.type, message: err.message } })
      return
    }
    if (err instanceof HeavyJobBusyError) {
      res.status(409).json({ error: { type: 'Busy', message: err.message } })
      return
    }
    throw err
  }
})

router.post('/:id/rescore', requireAuth, async (req, res) => {
  try {
    await assertFeature(req.user!, 'rescore', 'Re-picking the loop for another genre')
  } catch (err) {
    if (err instanceof PlanError) return sendPlanError(res, err)
    throw err
  }
  const genre = normalizeGenre(String(req.query.genre ?? ''))
  if (!genre) {
    res.status(400).json({ error: { type: 'BadRequest', message: `genre must be one of ${GENRES.join(', ')}` } })
    return
  }
  const id = String(req.params.id)
  if (getJob(id)?.userId !== req.user!.id) {
    res.status(404).json({ error: { type: 'NotFound', message: 'Job not found (it may have expired).' } })
    return
  }
  try {
    res.json(describeJob(await rescoreJob(id, genre)))
  } catch (err) {
    if (err instanceof RescoreError) {
      const status = err.type === 'NotFound' ? 404 : err.type === 'Busy' || err.type === 'NotReady' ? 409 : 500
      res.status(status).json({ error: { type: err.type, message: err.message } })
      return
    }
    throw err
  }
})

router.get('/:id', (req, res) => {
  const job = getJob(req.params.id)
  if (!job) {
    res.status(404).json({ error: { type: 'NotFound', message: 'Job not found (it may have expired).' } })
    return
  }
  res.json(describeJob(job))
})

router.get('/:id/:file.wav', (req, res) => {
  const file = filePath(req.params.id, req.params.file)
  if (!file) {
    res.status(404).json({ error: { type: 'NotFound', message: 'File not found.' } })
    return
  }
  res.sendFile(file)
})

router.delete('/:id', optionalAuth, async (req, res) => {
  const id = String(req.params.id)
  const mine = getJob(id)?.userId === (req.user?.id ?? null) // signed out: free-trial jobs only
  res.status(mine && (await deleteJob(id)) ? 204 : 404).end()
})

export default router
