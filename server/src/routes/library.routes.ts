import { randomUUID } from 'node:crypto'
import { Router, type NextFunction, type Request, type Response } from 'express'
import multer from 'multer'
import { z } from 'zod'
import prisma from '../db/prisma'
import { requireAuth } from '../middlewares/requireAuth.middleware'
import { normalizeGenre } from '../services/analyze.services.js'
import { cloudinaryReady, deleteFolder, uploadAudio } from '../services/cloudinary.services.js'
import { STEM_NAMES } from '../services/stems.services.js'
import { ApiResponse } from '../utils/apiResponse'
import type { Plan } from '@prisma/client'
import { PlanError, currentPlan, nextPlan, sendPlanError } from '../services/billing.services.js'
import { PLANS, planInfo } from '../config/plans.js'

// The signed-in user's saved loops. The audio lives on Cloudinary, under
// sonoscope/<userId>/<loopId>/ (sample.wav + one WAV per stem); the rows in Postgres.
//
// GET    /api/library        the user's loops, newest first
// GET    /api/library/:id    one loop, with what its page shows (details)
// POST   /api/library        multipart: meta (JSON), details (JSON, optional),
//                            sample (WAV), vocals … other (WAVs), original (WAV, optional)
//                            Up to the plan's saved-loop limit; the stems are kept on Producer only.
// DELETE /api/library/:id    remove a loop and its files

const router = Router()
router.use(requireAuth)

const MAX_FILE = 60 * 1024 * 1024
const MAX_DETAILS = 256 * 1024
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_FILE, files: 8, fields: 2, fieldSize: MAX_DETAILS } })
const FIELDS = [
  { name: 'sample', maxCount: 1 },
  { name: 'original', maxCount: 1 },
  ...STEM_NAMES.map((name) => ({ name, maxCount: 1 })),
]
const STEM_TYPES = ['VOCALS', 'DRUMS', 'BASS', 'GUITAR', 'PIANO', 'OTHER'] as const

const metaSchema = z
  .object({
    title: z.string().trim().min(1).max(200),
    genre: z.string().transform((g, ctx) => normalizeGenre(g) ?? (ctx.addIssue({ code: 'custom', message: 'Unknown genre' }), z.NEVER)),
    start: z.number().min(0),
    end: z.number().positive(),
    duration: z.number().positive(),
    bpm: z.number().min(0).max(400),
    key: z.string().max(32),
    bars: z.number().int().min(1).max(256),
    reason: z.string().max(4000),
    loopStems: z.array(z.enum(STEM_TYPES)).max(6),
    peaks: z.array(z.number().min(0).max(100)).max(512),
  })
  .refine((m) => m.end > m.start, { message: 'end must be after start', path: ['end'] })

// What the loop's own page shows beyond the columns: the analysis' reasons and
// mix, the beat grid inside the loop, the seam, the song's info. Free-form for
// the client; only its size is bounded.
const detailsSchema = z.record(z.string(), z.unknown())

const isWav = (b: Buffer) => b.length > 44 && b.toString('ascii', 0, 4) === 'RIFF' && b.toString('ascii', 8, 12) === 'WAVE'

/** The client's view of a saved loop. */
function view(row: Awaited<ReturnType<typeof findLoops>>[number]) {
  return {
    id: row.id,
    title: row.title,
    genre: row.genre,
    start: row.loopStart,
    end: row.loopEnd,
    duration: row.duration,
    bpm: row.bpm,
    key: row.key,
    bars: row.bars,
    reason: row.reason,
    loopStems: row.loopStems,
    peaks: row.peaks,
    sample: row.link,
    stems: row.stems
      ? Object.fromEntries(STEM_NAMES.map((s) => [s, row.stems![s]]))
      : null,
    createdAt: row.createdAt,
    details: (row.details ?? null) as Record<string, unknown> | null,
  }
}

function findLoops(userId: string, id?: string) {
  return prisma.sonofile.findMany({
    where: { userId, ...(id ? { id } : {}) },
    include: { stems: true },
    orderBy: { createdAt: 'desc' },
  })
}

router.get('/', async (req, res) => {
  const rows = await findLoops(req.user!.id)
  // The list doesn't need the details; the loop's page fetches them.
  ApiResponse.success(res, rows.map((r) => ({ ...view(r), details: null })))
})

router.get('/:id', async (req, res) => {
  const [row] = await findLoops(req.user!.id, String(req.params.id))
  if (!row) {
    res.status(404).json({ success: false, message: 'Loop not found' })
    return
  }
  ApiResponse.success(res, view(row))
})

// multer's own errors (too big, too many files) as a 400 with a readable message.
function receive(req: Request, res: Response, next: NextFunction) {
  upload.fields(FIELDS)(req, res, (err: unknown) => {
    if (err instanceof multer.MulterError) {
      const message = err.code === 'LIMIT_FILE_SIZE' ? 'One of the files is over 60 MB.' : `Upload rejected: ${err.message}`
      ApiResponse.badRequest(res, message)
      return
    }
    if (err) return next(err)
    next()
  })
}

function libraryFull(plan: Plan, limit: number) {
  const upgrade = nextPlan(plan)
  return new PlanError(
    `Your library is full: ${PLANS[plan].name} keeps ${limit} loops. Remove one${upgrade ? `, or upgrade to ${PLANS[upgrade].name} to keep more` : ''}.`,
    'LimitReached',
    plan,
    upgrade,
  )
}

// Refuse before receiving the upload when the plan's library is full.
async function checkRoom(req: Request, res: Response, next: NextFunction) {
  const user = req.user!
  const plan = await currentPlan(user)
  const info = planInfo(plan)
  const limit = info.limits.savedLoops
  if (limit !== null && (await prisma.sonofile.count({ where: { userId: user.id } })) >= limit) {
    sendPlanError(res, libraryFull(plan, limit))
    return
  }
  res.locals.keepStems = info.features.savedStems
  res.locals.plan = plan
  res.locals.limit = limit
  next()
}

router.post('/', checkRoom, receive, async (req, res) => {
  if (!cloudinaryReady()) {
    res.status(503).json({
      success: false,
      message: 'Saving loops needs Cloudinary: set CLOUDINARY_URL in server/.env and restart the server.',
    })
    return
  }

  let raw: unknown
  try {
    raw = JSON.parse(String(req.body?.meta ?? ''))
  } catch {
    ApiResponse.badRequest(res, 'meta must be JSON')
    return
  }
  const meta = metaSchema.safeParse(raw)
  if (!meta.success) {
    ApiResponse.badRequest(res, 'Invalid loop details', z.flattenError(meta.error).fieldErrors)
    return
  }
  let details: Record<string, unknown> | null = null
  if (req.body?.details) {
    let parsed: unknown
    try {
      parsed = JSON.parse(String(req.body.details))
    } catch {
      ApiResponse.badRequest(res, 'details must be JSON')
      return
    }
    const d = detailsSchema.safeParse(parsed)
    if (!d.success) {
      ApiResponse.badRequest(res, 'details must be a JSON object')
      return
    }
    details = d.data
  }
  const files = (req.files ?? {}) as Record<string, Express.Multer.File[]>
  const sample = files.sample?.[0]
  if (!sample || !isWav(sample.buffer)) {
    ApiResponse.badRequest(res, 'Send the sample as a WAV file in the "sample" field.')
    return
  }
  const stems = STEM_NAMES.map((s) => [s, files[s]?.[0]] as const)
  const sentStems = stems.every(([, f]) => f && isWav(f.buffer))
  if (stems.some(([, f]) => f) && !sentStems) {
    ApiResponse.badRequest(res, 'Send all six stems as WAV files, or none.')
    return
  }
  // Keeping the stems (to remix a saved loop) is a Producer feature.
  const hasStems = sentStems && res.locals.keepStems === true

  const original = files.original?.[0]
  if (original && !isWav(original.buffer)) {
    ApiResponse.badRequest(res, 'The original must be a WAV file.')
    return
  }

  const userId = req.user!.id
  const id = randomUUID()
  const folder = `sonoscope/${userId}/${id}`
  let urls: [string, ...string[]]
  let originalUrl: string | null = null
  try {
    ;[urls, originalUrl] = await Promise.all([
      Promise.all([
        uploadAudio(sample.buffer, folder, 'sample'),
        ...(hasStems ? stems.map(([s, f]) => uploadAudio(f!.buffer, folder, s)) : []),
      ]) as Promise<[string, ...string[]]>,
      original ? uploadAudio(original.buffer, folder, 'original') : Promise.resolve(null),
    ])
  } catch (err) {
    await deleteFolder(folder)
    res.status(502).json({ success: false, message: `Couldn't upload to Cloudinary: ${(err as Error).message}` })
    return
  }

  const m = meta.data
  let saved: { createdAt: Date }
  try {
    saved = await prisma.sonofile.create({
      data: {
        id,
        userId,
        link: urls[0],
        genre: m.genre,
        loopStart: m.start,
        loopEnd: m.end,
        reason: m.reason,
        loopStems: m.loopStems,
        title: m.title,
        bpm: m.bpm,
        key: m.key,
        duration: m.duration,
        bars: m.bars,
        peaks: m.peaks,
        ...(details || originalUrl ? { details: { ...details, ...(originalUrl ? { original: originalUrl } : {}) } as object } : {}),
        ...(hasStems
          ? { stems: { create: Object.fromEntries(STEM_NAMES.map((s, i) => [s, urls[i + 1]])) as Record<(typeof STEM_NAMES)[number], string> } }
          : {}),
      },
    })
  } catch (err) {
    await deleteFolder(folder) // don't leave orphaned audio behind
    throw err
  }
  // Two saves at once both pass checkRoom: keep the first ones up to the limit, undo this one if it's past it.
  const limit = res.locals.limit as number | null
  if (limit !== null && (await prisma.sonofile.count({ where: { userId, createdAt: { lte: saved.createdAt } } })) > limit) {
    await prisma.sonofile.delete({ where: { id } })
    await deleteFolder(folder)
    sendPlanError(res, libraryFull(res.locals.plan as Plan, limit))
    return
  }
  const [row] = await findLoops(userId, id)
  ApiResponse.created(res, row ? view(row) : { id }, 'Saved to your library')
})

router.delete('/:id', async (req, res) => {
  const userId = req.user!.id
  const id = String(req.params.id)
  const { count } = await prisma.sonofile.deleteMany({ where: { id, userId } })
  if (!count) {
    res.status(404).json({ success: false, message: 'Loop not found' })
    return
  }
  if (cloudinaryReady()) await deleteFolder(`sonoscope/${userId}/${id}`)
  ApiResponse.success(res, { id }, 'Deleted')
})

export default router
