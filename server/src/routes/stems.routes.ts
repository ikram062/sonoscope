import express, { Router } from 'express'
import { HeavyJobBusyError } from '../services/heavy-job.js'
import { requireAuth } from '../middlewares/requireAuth.middleware'
import { PlanError, assertAllowance, currentPlan, recordUsage, sendPlanError } from '../services/billing.services.js'
import { PLANS, PLAN_ORDER, planInfo } from '../config/plans.js'
import {
  deleteJob,
  describeJob,
  getJob,
  isPythonReady,
  startJob,
  stemPath,
} from '../services/stems.services.js'

// GET    /api/stems/status                { ready, model }: is the Python separator installed?
// POST   /api/stems?clip=30&device=auto   body: raw audio bytes, header X-Filename
//        (signed in; counts against the plan's monthly separations when it finishes;
//        the free plan separates clips, not whole songs)
// GET    /api/stems/:id                   job status (poll until status !== "running")
// GET    /api/stems/:id/:stem.wav         one stem (vocals, drums, bass, guitar, piano, other)
// DELETE /api/stems/:id                   cancel/remove the job and its files

const router = Router()
const DEVICES = new Set(['auto', 'cpu', 'cuda', 'mps'])

router.post('/', requireAuth, express.raw({ type: () => true, limit: '100mb' }), async (req, res) => {
  if (!isPythonReady()) {
    res.status(503).json({
      error: { type: 'NotInstalled', message: 'Stem separator not installed. See stems/README.md (create stems/.venv).' },
    })
    return
  }
  const fileName = decodeURIComponent(req.header('x-filename') ?? '')
  if (!fileName || !Buffer.isBuffer(req.body) || req.body.length === 0) {
    res.status(400).json({ error: { type: 'BadRequest', message: 'Send the audio file as the body with an X-Filename header.' } })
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

  const user = req.user!
  try {
    const plan = await currentPlan(user)
    const maxSeconds = planInfo(plan).limits.separationSeconds
    if (maxSeconds !== null && (clip === null || clip > maxSeconds)) {
      const upgrade = PLAN_ORDER.find((p) => PLANS[p].limits.separationSeconds === null) ?? null
      throw new PlanError(
        `Separating whole songs is part of the ${upgrade ? PLANS[upgrade].name : 'paid'} plan. ` +
          `On ${planInfo(plan).name}, pick a clip of up to ${maxSeconds} s.`,
        'PlanRequired',
        plan,
        upgrade,
      )
    }
    await assertAllowance(user, 'SEPARATION')
    const job = await startJob({
      userId: user.id,
      data: req.body,
      fileName,
      clipSeconds: clip,
      device,
      onEnd: (ok) => ok && recordUsage(user.id, 'SEPARATION'),
    })
    res.status(202).json(describeJob(job))
  } catch (err) {
    if (err instanceof PlanError) return sendPlanError(res, err)
    if (err instanceof HeavyJobBusyError) {
      res.status(409).json({ error: { type: 'Busy', message: err.message } })
      return
    }
    throw err
  }
})

// Lets the UI show whether the separator can run before anyone uploads.
router.get('/status', (_req, res) => {
  res.json({ ready: isPythonReady(), model: 'htdemucs_6s' })
})

router.get('/:id', (req, res) => {
  const job = getJob(req.params.id)
  if (!job) {
    res.status(404).json({ error: { type: 'NotFound', message: 'Job not found (it may have expired).' } })
    return
  }
  res.json(describeJob(job))
})

router.get('/:id/:stem.wav', (req, res) => {
  const file = stemPath(req.params.id, req.params.stem)
  if (!file) {
    res.status(404).json({ error: { type: 'NotFound', message: 'Stem not found.' } })
    return
  }
  res.sendFile(file)
})

router.delete('/:id', requireAuth, async (req, res) => {
  const id = String(req.params.id)
  const mine = getJob(id)?.userId === req.user!.id
  res.status(mine && (await deleteJob(id)) ? 204 : 404).end()
})

export default router
