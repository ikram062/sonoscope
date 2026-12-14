import express, { Router, type Request } from 'express'
import { z } from 'zod'
import { requireAuth } from '../middlewares/requireAuth.middleware'
import prisma from '../db/prisma'
import {
  BillingError,
  billingSelect,
  billingState,
  buyCredits,
  catalogue,
  changePlan,
  confirmCheckout,
  handleWebhook,
  portalUrl,
} from '../services/billing.services.js'
import { ApiResponse } from '../utils/apiResponse'
import logger from '../config/logger'

// Plans and the signed-in user's subscription.
//
// GET  /api/billing/plans      the plans, prices and limits (no sign-in needed)
// GET  /api/billing            the user's plan, renewal and this month's usage
// POST /api/billing/change     { plan, interval? } → { url } to pay on Stripe, or { url: null } when done here
// POST /api/billing/credits    { pack } → { url } to pay on Stripe, or { url: null } when added here
// POST /api/billing/confirm    { session } after Stripe Checkout: apply the new plan or credits now
// POST /api/billing/portal     → { url } of Stripe's billing page (card, invoices, cancel)
// POST /api/billing/webhook    Stripe's events (mounted in app.ts: it needs the raw body)

const router = Router()

/** Where Stripe sends the user back to: APP_URL, else the page that asked. */
function appUrl(req: Request) {
  const fromEnv = process.env.APP_URL?.replace(/\/+$/, '')
  if (fromEnv) return fromEnv
  const origin = req.header('origin')
  return origin && /^https?:\/\/[^/]+$/.test(origin) ? origin : 'http://localhost:5173'
}

router.get('/plans', (_req, res) => {
  ApiResponse.success(res, catalogue())
})

router.use(requireAuth)

router.get('/', async (req, res) => {
  ApiResponse.success(res, await billingState(req.user!))
})

const changeSchema = z.object({
  plan: z.enum(['FREE', 'MUSIC_LOVER', 'PRODUCER']),
  interval: z.enum(['month', 'year']).default('month'),
})

router.post('/change', async (req, res) => {
  const body = changeSchema.safeParse(req.body)
  if (!body.success) return ApiResponse.badRequest(res, 'plan must be FREE, MUSIC_LOVER or PRODUCER; interval month or year')
  try {
    const { url } = await changePlan(req.user!, body.data.plan, appUrl(req), body.data.interval)
    ApiResponse.success(res, { url, billing: url ? null : await billingState(await fresh(req)) })
  } catch (err) {
    sendBillingError(res, err)
  }
})

router.post('/credits', async (req, res) => {
  const pack = z.string().max(40).safeParse(req.body?.pack)
  if (!pack.success) return ApiResponse.badRequest(res, 'pack must be a credit pack id')
  try {
    const { url } = await buyCredits(req.user!, pack.data, appUrl(req))
    ApiResponse.success(res, { url, billing: url ? null : await billingState(await fresh(req)) })
  } catch (err) {
    sendBillingError(res, err)
  }
})

router.post('/confirm', async (req, res) => {
  const session = z.string().startsWith('cs_').max(300).safeParse(req.body?.session)
  if (!session.success) return ApiResponse.badRequest(res, 'session must be a Checkout session id')
  try {
    await confirmCheckout(req.user!, session.data)
    ApiResponse.success(res, await billingState(await fresh(req)))
  } catch (err) {
    sendBillingError(res, err)
  }
})

router.post('/portal', async (req, res) => {
  try {
    ApiResponse.success(res, { url: await portalUrl(req.user!, appUrl(req)) })
  } catch (err) {
    sendBillingError(res, err)
  }
})

/** The user again, after a change to their plan. */
function fresh(req: Request) {
  return prisma.user.findUniqueOrThrow({ where: { id: req.user!.id }, select: billingSelect })
}

function sendBillingError(res: express.Response, err: unknown) {
  if (err instanceof BillingError) {
    res.status(err.status).json({ success: false, message: err.message })
    return
  }
  // Stripe's own errors (a bad key, a declined card…): say what Stripe said.
  const stripeMessage = (err as { type?: string; message?: string })?.type?.startsWith('Stripe')
    ? (err as Error).message
    : null
  if (stripeMessage) {
    logger.error('Stripe request failed', { error: stripeMessage })
    res.status(502).json({ success: false, message: `Stripe: ${stripeMessage}` })
    return
  }
  throw err
}

/** Stripe's webhook. Mounted before express.json(), which would spoil the signature. */
export const webhook = Router().post('/', express.raw({ type: 'application/json', limit: '1mb' }), async (req, res) => {
  try {
    await handleWebhook(req.body as Buffer, req.header('stripe-signature') ?? '')
    res.json({ received: true })
  } catch (err) {
    if (err instanceof BillingError) {
      res.status(err.status).json({ message: err.message })
      return
    }
    logger.error('Stripe webhook rejected', { error: String((err as Error).message) })
    res.status(400).json({ message: 'Webhook rejected' })
  }
})

export default router
