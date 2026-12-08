import type { Response } from 'express'
import Stripe from 'stripe'
import type { Plan, UsageKind } from '@prisma/client'
import prisma from '../db/prisma'
import { CURRENCY, PLANS, PLAN_ORDER, planInfo } from '../config/plans.js'
import logger from '../config/logger'

// Plans, usage and Stripe.
//
// Billing runs in one of three modes:
//   stripe  STRIPE_SECRET_KEY is set: paid plans go through Stripe Checkout, and
//           Stripe's subscription is the truth (webhook, or a sync when it's read).
//   test    no key, not production: switching plans applies at once, no payment.
//           For development and demos only.
//   off     no key in production: paid plans can't be bought.

export type BillingMode = 'stripe' | 'test' | 'off'

export function billingMode(): BillingMode {
  if (process.env.STRIPE_SECRET_KEY) return 'stripe'
  return process.env.NODE_ENV === 'production' ? 'off' : 'test'
}

let client: Stripe | null = null
function stripe() {
  client ??= new Stripe(process.env.STRIPE_SECRET_KEY!)
  return client
}

/** The user fields billing needs. */
export type BillingUser = {
  id: string
  email: string
  username: string
  plan: Plan
  stripeCustomerId: string | null
  stripeSubscriptionId: string | null
  planStatus: string | null
  planRenewsAt: Date | null
  planCancelling: boolean
}

export const billingSelect = {
  id: true,
  email: true,
  username: true,
  plan: true,
  stripeCustomerId: true,
  stripeSubscriptionId: true,
  planStatus: true,
  planRenewsAt: true,
  planCancelling: true,
} as const

/* ---------- usage ---------- */

/** Allowances reset on the 1st of each month (UTC). */
export function monthStart(now = new Date()) {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1))
}
export function nextMonthStart(now = new Date()) {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1))
}

export function usedThisMonth(userId: string, kind: UsageKind) {
  return prisma.usage.count({ where: { userId, kind, createdAt: { gte: monthStart() } } })
}

/** Count a finished job. Never throws: a lost count must not fail a finished job. */
export function recordUsage(userId: string, kind: UsageKind) {
  prisma.usage.create({ data: { userId, kind } }).catch((err) => logger.error('could not record usage', { error: String(err) }))
}

const NOUN: Record<UsageKind, [string, string]> = {
  ANALYSIS: ['sample find', 'sample finds'],
  SEPARATION: ['stem separation', 'stem separations'],
}

/** The cheapest plan above this one, to suggest when a limit is hit. */
export function nextPlan(plan: Plan): Plan | null {
  return PLAN_ORDER[PLAN_ORDER.indexOf(plan) + 1] ?? null
}

const day = (d: Date) => d.toLocaleDateString('en-US', { month: 'long', day: 'numeric', timeZone: 'UTC' })

/** A limit or a paid feature the user's plan doesn't include. Sent as 402. */
export class PlanError extends Error {
  constructor(
    message: string,
    readonly type: 'LimitReached' | 'PlanRequired',
    readonly plan: Plan,
    /** The plan that would allow it. */
    readonly upgrade: Plan | null,
  ) {
    super(message)
  }
}

/** One shape both of the web app's error readers understand (api.ts and analyze-api.ts). */
export function sendPlanError(res: Response, err: PlanError) {
  const error = { type: err.type, message: err.message, plan: err.plan, upgrade: err.upgrade }
  res.status(402).json({ success: false, message: err.message, error })
}

/** Throws PlanError if the user has used this month's allowance. */
export async function assertAllowance(user: BillingUser, kind: UsageKind) {
  const plan = await currentPlan(user)
  const info = planInfo(plan)
  const limit = kind === 'ANALYSIS' ? info.limits.analyses : info.limits.separations
  if (limit === null) return
  if ((await usedThisMonth(user.id, kind)) < limit) return
  const upgrade = nextPlan(plan)
  throw new PlanError(
    `You've used your ${limit} ${NOUN[kind][limit === 1 ? 0 : 1]} for this month on the ${info.name} plan. ` +
      `They come back on ${day(nextMonthStart())}${upgrade ? `, or upgrade to ${PLANS[upgrade].name} for more` : ''}.`,
    'LimitReached',
    plan,
    upgrade,
  )
}

/** Throws PlanError if the plan lacks a paid feature. */
export async function assertFeature(user: BillingUser, feature: keyof (typeof PLANS)['FREE']['features'], what: string) {
  const plan = await currentPlan(user)
  if (planInfo(plan).features[feature]) return
  const upgrade = PLAN_ORDER.find((p) => PLANS[p].features[feature]) ?? null
  throw new PlanError(
    `${what} is part of the ${upgrade ? PLANS[upgrade].name : 'paid'} plan.`,
    'PlanRequired',
    plan,
    upgrade,
  )
}

/* ---------- the user's plan ---------- */

const LIVE = new Set(['active', 'trialing', 'past_due'])

function planOfPrice(price: Stripe.Price | null | undefined): Plan | null {
  if (!price) return null
  const byKey = PLAN_ORDER.find((p) => PLANS[p].lookupKey && PLANS[p].lookupKey === price.lookup_key)
  if (byKey) return byKey
  const meta = price.metadata?.plan as Plan | undefined
  return meta && meta in PLANS ? meta : null
}

/** Copy a Stripe subscription onto its user: plan, status, renewal, cancellation. */
export async function applySubscription(sub: Stripe.Subscription) {
  const customerId = typeof sub.customer === 'string' ? sub.customer : sub.customer.id
  const user = await prisma.user.findFirst({
    where: { OR: [{ stripeSubscriptionId: sub.id }, { stripeCustomerId: customerId }] },
    select: { id: true, stripeSubscriptionId: true },
  })
  if (!user) return
  const live = LIVE.has(sub.status)
  // An old subscription ending must not undo the one that replaced it.
  if (!live && user.stripeSubscriptionId && user.stripeSubscriptionId !== sub.id) return
  // A second subscription (two checkouts in two tabs): keep the newest, end the other.
  if (live && user.stripeSubscriptionId && user.stripeSubscriptionId !== sub.id && billingMode() === 'stripe') {
    await stripe()
      .subscriptions.cancel(user.stripeSubscriptionId, { prorate: true })
      .catch((err) => logger.error('could not cancel the replaced subscription', { error: String(err) }))
  }
  const item = sub.items.data[0]
  const plan = planOfPrice(item?.price)
  await prisma.user.update({
    where: { id: user.id },
    data: {
      plan: live && plan ? plan : 'FREE',
      stripeSubscriptionId: live ? sub.id : null,
      planStatus: sub.status,
      planRenewsAt: live && item ? new Date(item.current_period_end * 1000) : null,
      planCancelling: live && (sub.cancel_at_period_end || sub.cancel_at !== null),
    },
  })
}

/**
 * The user's plan, checked with Stripe once the paid period has run out (so a
 * cancelled or unpaid subscription ends even without the webhook).
 */
export async function currentPlan(user: BillingUser): Promise<Plan> {
  if (
    billingMode() === 'stripe' &&
    user.stripeSubscriptionId &&
    (!user.planRenewsAt || user.planRenewsAt.getTime() < Date.now())
  ) {
    try {
      await applySubscription(await stripe().subscriptions.retrieve(user.stripeSubscriptionId))
      const fresh = await prisma.user.findUnique({ where: { id: user.id }, select: { plan: true } })
      return fresh?.plan ?? 'FREE'
    } catch (err) {
      logger.error('could not refresh the subscription from Stripe', { error: String(err) })
    }
  }
  return user.plan
}

/* ---------- Stripe ---------- */

const priceIds = new Map<Plan, string>()

/** The Stripe price for a paid plan, created from config/plans.ts the first time. */
async function priceFor(plan: Plan) {
  const cached = priceIds.get(plan)
  if (cached) return cached
  const info = PLANS[plan]
  if (!info.lookupKey) throw new Error(`${info.name} has no price`)
  const found = await stripe().prices.list({ lookup_keys: [info.lookupKey], active: true, limit: 1 })
  const price =
    found.data[0] ??
    (await stripe().prices.create({
      currency: CURRENCY,
      unit_amount: info.price,
      recurring: { interval: 'month' },
      lookup_key: info.lookupKey,
      product_data: { name: `Sonoscope ${info.name}`, metadata: { plan } },
      metadata: { plan },
    }))
  priceIds.set(plan, price.id)
  return price.id
}

async function customerFor(user: BillingUser) {
  if (user.stripeCustomerId) return user.stripeCustomerId
  const customer = await stripe().customers.create({
    email: user.email,
    name: user.username,
    metadata: { userId: user.id },
  })
  await prisma.user.update({ where: { id: user.id }, data: { stripeCustomerId: customer.id } })
  return customer.id
}

export class BillingError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message)
  }
}

/**
 * Move the user to a plan. Returns a Stripe Checkout URL when they need to pay
 * for a first subscription; otherwise the change is made here and `url` is null.
 */
export async function changePlan(user: BillingUser, plan: Plan, appUrl: string): Promise<{ url: string | null }> {
  const mode = billingMode()
  if (mode === 'off') throw new BillingError('Payments are not set up on this server yet.', 503)

  if (mode === 'test') {
    await prisma.user.update({
      where: { id: user.id },
      data:
        plan === 'FREE'
          ? { plan: 'FREE', planStatus: null, planRenewsAt: null, planCancelling: false }
          : { plan, planStatus: 'test', planRenewsAt: null, planCancelling: false },
    })
    return { url: null }
  }

  const subId = user.stripeSubscriptionId
  const sub = subId ? await stripe().subscriptions.retrieve(subId) : null
  const live = sub && LIVE.has(sub.status) ? sub : null

  // Back to free: the paid plan runs to the end of the period it's paid for.
  if (plan === 'FREE') {
    if (live) await applySubscription(await stripe().subscriptions.update(live.id, { cancel_at_period_end: true }))
    return { url: null }
  }

  if (live) {
    const item = live.items.data[0]!
    const from = planOfPrice(item.price)
    // Changing plan (or keeping this one) means it no longer ends: undo a scheduled cancellation.
    // Done on its own: a pending_if_incomplete update below accepts only the items.
    const resumed = await resume(live)
    if (from === plan) {
      await applySubscription(resumed)
      return { url: null }
    }
    const upgrading = PLAN_ORDER.indexOf(plan) > PLAN_ORDER.indexOf(from ?? 'FREE')
    const updated = await stripe().subscriptions.update(live.id, {
      items: [{ id: item.id, price: await priceFor(plan) }],
      // Upgrades: charge the difference now, and only switch if that payment goes through.
      // Downgrades: credit the difference on the next invoice.
      proration_behavior: upgrading ? 'always_invoice' : 'create_prorations',
      ...(upgrading ? { payment_behavior: 'pending_if_incomplete' as const } : {}),
    })
    await applySubscription(updated)
    if (updated.pending_update) {
      throw new BillingError(
        "Your card was declined for the upgrade, so your plan hasn't changed. Update it in Manage billing and try again.",
        402,
      )
    }
    return { url: null }
  }

  const session = await stripe().checkout.sessions.create({
    mode: 'subscription',
    customer: await customerFor(user),
    client_reference_id: user.id,
    line_items: [{ price: await priceFor(plan), quantity: 1 }],
    allow_promotion_codes: true,
    subscription_data: { metadata: { userId: user.id, plan } },
    success_url: `${appUrl}/account/plan?checkout={CHECKOUT_SESSION_ID}`,
    cancel_url: `${appUrl}/pricing?checkout=cancelled`,
  })
  if (!session.url) throw new BillingError('Stripe did not return a checkout page.', 502)
  return { url: session.url }
}

/** Undo a scheduled cancellation, whichever way it was set (the portal may use either). */
async function resume(sub: Stripe.Subscription) {
  if (sub.cancel_at_period_end) return stripe().subscriptions.update(sub.id, { cancel_at_period_end: false })
  if (sub.cancel_at !== null) return stripe().subscriptions.update(sub.id, { cancel_at: '' })
  return sub
}

/** After Checkout: apply the new subscription now, without waiting for the webhook. */
export async function confirmCheckout(user: BillingUser, sessionId: string) {
  if (billingMode() !== 'stripe') return
  const session = await stripe().checkout.sessions.retrieve(sessionId, { expand: ['subscription'] })
  const owner = typeof session.customer === 'string' ? session.customer : session.customer?.id
  if (session.client_reference_id !== user.id && owner !== user.stripeCustomerId) {
    throw new BillingError('That checkout belongs to another account.', 403)
  }
  if (session.status !== 'complete' || !session.subscription || typeof session.subscription === 'string') return
  await applySubscription(session.subscription)
}

/** Stripe's page for the card, invoices and cancelling. */
export async function portalUrl(user: BillingUser, appUrl: string) {
  if (billingMode() !== 'stripe' || !user.stripeCustomerId) {
    throw new BillingError('There is no billing to manage on this account.', 400)
  }
  const session = await stripe().billingPortal.sessions.create({
    customer: user.stripeCustomerId,
    return_url: `${appUrl}/account/plan`,
  })
  return session.url
}

/** Verify and apply a webhook event. Throws on a bad signature. */
export async function handleWebhook(body: Buffer, signature: string) {
  const secret = process.env.STRIPE_WEBHOOK_SECRET
  if (!secret) throw new BillingError('STRIPE_WEBHOOK_SECRET is not set.', 503)
  const event = stripe().webhooks.constructEvent(body, signature, secret)
  switch (event.type) {
    case 'customer.subscription.created':
    case 'customer.subscription.updated':
    case 'customer.subscription.deleted':
      await applySubscription(event.data.object)
      break
    case 'checkout.session.completed': {
      const sub = event.data.object.subscription
      if (sub) await applySubscription(await stripe().subscriptions.retrieve(typeof sub === 'string' ? sub : sub.id))
      break
    }
  }
}

/* ---------- what the web app shows ---------- */

export async function billingState(user: BillingUser) {
  const plan = await currentPlan(user)
  const fresh = plan === user.plan ? user : await prisma.user.findUniqueOrThrow({ where: { id: user.id }, select: billingSelect })
  const { limits, features } = planInfo(plan)
  const [analyses, separations, savedLoops] = await Promise.all([
    usedThisMonth(user.id, 'ANALYSIS'),
    usedThisMonth(user.id, 'SEPARATION'),
    prisma.sonofile.count({ where: { userId: user.id } }),
  ])
  return {
    mode: billingMode(),
    plan,
    status: fresh.planStatus,
    renewsAt: fresh.planRenewsAt?.toISOString() ?? null,
    cancelling: fresh.planCancelling,
    canManage: billingMode() === 'stripe' && !!fresh.stripeCustomerId,
    resetsAt: nextMonthStart().toISOString(),
    limits,
    features,
    usage: {
      analyses: { used: analyses, limit: limits.analyses },
      separations: { used: separations, limit: limits.separations },
      savedLoops: { used: savedLoops, limit: limits.savedLoops },
    },
  }
}

export function catalogue() {
  return { mode: billingMode(), currency: CURRENCY, plans: PLAN_ORDER.map((p) => PLANS[p]) }
}
