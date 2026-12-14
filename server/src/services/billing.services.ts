import type { Response } from 'express'
import { randomUUID } from 'node:crypto'
import Stripe from 'stripe'
import { Prisma, type Plan, type UsageKind } from '@prisma/client'
import prisma from '../db/prisma'
import { CREDIT_PACKS, CURRENCY, PLANS, PLAN_ORDER, packInfo, planInfo, type Interval } from '../config/plans.js'
import logger from '../config/logger'

// Plans, usage and Stripe.
//
// Billing runs in one of three modes, chosen by PAYMENTS in the environment:
//   off     the default. Nothing can be bought and nobody can change plan: paid
//           plans are given by hand to invited testers (npm run tester).
//           Payments stay switched off until the legal side is sorted.
//   stripe  PAYMENTS=stripe and STRIPE_SECRET_KEY set: paid plans go through Stripe
//           Checkout, and Stripe's subscription is the truth (webhook, or a sync).
//   test    PAYMENTS=test, not production: switching plans applies at once, no
//           payment. For development and demos only.

export type BillingMode = 'stripe' | 'test' | 'off'

export function billingMode(): BillingMode {
  const wanted = process.env.PAYMENTS
  if (wanted === 'stripe' && process.env.STRIPE_SECRET_KEY) return 'stripe'
  if (wanted === 'test' && process.env.NODE_ENV !== 'production') return 'test'
  return 'off'
}

const PAUSED = 'Paid plans are invite-only for now: Sonoscope is not taking payments yet.'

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
  planInterval: string | null
  credits: number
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
  planInterval: true,
  credits: true,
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

/**
 * Throws PlanError if the user has used this month's allowance. A sample find past
 * it can still run on a bought credit: then `credit` is true, and the job's end
 * should spend it (spendCredit) instead of counting usage.
 */
export async function assertAllowance(user: BillingUser, kind: UsageKind): Promise<{ credit: boolean }> {
  const plan = await currentPlan(user)
  const info = planInfo(plan)
  const limit = kind === 'ANALYSIS' ? info.limits.analyses : info.limits.separations
  if (limit === null) return { credit: false }
  if ((await usedThisMonth(user.id, kind)) < limit) return { credit: false }
  if (kind === 'ANALYSIS') {
    const fresh = await prisma.user.findUnique({ where: { id: user.id }, select: { credits: true } })
    if ((fresh?.credits ?? 0) > 0) return { credit: true }
  }
  const upgrade = billingMode() === 'off' ? null : nextPlan(plan)
  const ways = [
    upgrade ? `upgrade to ${PLANS[upgrade].name}` : null,
    kind === 'ANALYSIS' && billingMode() !== 'off' ? 'buy a pack of sample finds' : null,
  ].filter(Boolean)
  throw new PlanError(
    `You've used your ${limit} ${NOUN[kind][limit === 1 ? 0 : 1]} for this month on the ${info.name} plan. ` +
      `They come back on ${day(nextMonthStart())}${ways.length ? `, or ${ways.join(' or ')} for more` : ''}.`,
    'LimitReached',
    plan,
    upgrade,
  )
}

/** Spend one bought sample find. Never throws, and never goes below zero. */
export function spendCredit(userId: string) {
  prisma.user
    .updateMany({ where: { id: userId, credits: { gt: 0 } }, data: { credits: { decrement: 1 } } })
    .catch((err) => logger.error('could not spend a credit', { error: String(err) }))
}

/** Add a pack's sample finds, once per purchase `ref` (a Checkout session or a test id). */
export async function grantCredits(userId: string, packId: string, ref: string) {
  const pack = packInfo(packId)
  if (!pack) throw new BillingError('That credit pack no longer exists.', 400)
  try {
    await prisma.$transaction([
      prisma.creditPurchase.create({ data: { userId, ref, pack: pack.id, credits: pack.credits, amount: pack.price } }),
      prisma.user.update({ where: { id: userId }, data: { credits: { increment: pack.credits } } }),
    ])
  } catch (err) {
    // Already granted (the redirect and the webhook both confirm a purchase).
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') return
    throw err
  }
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
  const byKey = PLAN_ORDER.find(
    (p) => price.lookup_key && (PLANS[p].lookupKey === price.lookup_key || PLANS[p].annualLookupKey === price.lookup_key),
  )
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
      planInterval: live && plan ? (item?.price.recurring?.interval ?? 'month') : null,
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

const priceIds = new Map<string, string>()
const productIds = new Set<string>()

/** A Stripe product under our own id, created the first time. */
async function stripeProduct(id: string, name: string, metadata: Record<string, string>) {
  if (productIds.has(id)) return id
  try {
    await stripe().products.retrieve(id)
  } catch (err) {
    if ((err as { code?: string }).code !== 'resource_missing') throw err
    await stripe().products.create({ id, name, metadata })
  }
  productIds.add(id)
  return id
}

// Tags our Checkout Sessions so the Dashboard can tell the two flows apart.
const CHECKOUT_TAG = { plan: 'sonoscope_plan_qzhrwkfm', pack: 'sonoscope_pack_qzhrwkfm' }

/** A Stripe price by lookup key, created from `make` the first time. */
async function stripePrice(lookupKey: string, make: () => Stripe.PriceCreateParams) {
  const cached = priceIds.get(lookupKey)
  if (cached) return cached
  const found = await stripe().prices.list({ lookup_keys: [lookupKey], active: true, limit: 1 })
  const price = found.data[0] ?? (await stripe().prices.create({ ...make(), lookup_key: lookupKey }))
  priceIds.set(lookupKey, price.id)
  return price.id
}

/** The Stripe price for a paid plan, monthly or yearly, from config/plans.ts. */
async function priceFor(plan: Plan, interval: Interval) {
  const info = PLANS[plan]
  const key = interval === 'year' ? info.annualLookupKey : info.lookupKey
  if (!key) throw new Error(`${info.name} has no price`)
  const product = await stripeProduct(`sonoscope_plan_${plan.toLowerCase()}`, `Sonoscope ${info.name}`, { plan })
  return stripePrice(key, () => ({
    currency: CURRENCY,
    unit_amount: interval === 'year' ? info.annualPrice : info.price,
    recurring: { interval },
    product,
    nickname: `${info.name} ${interval === 'year' ? 'yearly' : 'monthly'}`,
    metadata: { plan, interval },
  }))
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
export async function changePlan(
  user: BillingUser,
  plan: Plan,
  appUrl: string,
  interval: Interval = 'month',
): Promise<{ url: string | null }> {
  const mode = billingMode()
  if (mode === 'off') throw new BillingError(PAUSED, 403)

  if (mode === 'test') {
    await prisma.user.update({
      where: { id: user.id },
      data:
        plan === 'FREE'
          ? { plan: 'FREE', planStatus: null, planRenewsAt: null, planCancelling: false, planInterval: null }
          : { plan, planStatus: 'test', planRenewsAt: null, planCancelling: false, planInterval: interval },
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
    const fromInterval = item.price.recurring?.interval === 'year' ? 'year' : 'month'
    if (from === plan && fromInterval === interval) {
      await applySubscription(resumed)
      return { url: null }
    }
    // A higher plan, or the same plan paid yearly instead of monthly: paid for now.
    const upgrading =
      PLAN_ORDER.indexOf(plan) > PLAN_ORDER.indexOf(from ?? 'FREE') ||
      (from === plan && interval === 'year')
    const updated = await stripe().subscriptions.update(live.id, {
      items: [{ id: item.id, price: await priceFor(plan, interval) }],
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
    integration_identifier: CHECKOUT_TAG.plan,
    customer: await customerFor(user),
    client_reference_id: user.id,
    line_items: [{ price: await priceFor(plan, interval), quantity: 1 }],
    allow_promotion_codes: true,
    subscription_data: { metadata: { userId: user.id, plan, interval } },
    success_url: `${appUrl}/account/plan?checkout={CHECKOUT_SESSION_ID}`,
    cancel_url: `${appUrl}/pricing?checkout=cancelled`,
  })
  if (!session.url) throw new BillingError('Stripe did not return a checkout page.', 502)
  return { url: session.url }
}

/**
 * Buy a credit pack: a Stripe Checkout URL to pay on, or null when it's added here
 * (test mode, for development and demos).
 */
export async function buyCredits(user: BillingUser, packId: string, appUrl: string): Promise<{ url: string | null }> {
  const pack = packInfo(packId)
  if (!pack) throw new BillingError('That credit pack no longer exists.', 400)
  const mode = billingMode()
  if (mode === 'off') throw new BillingError(PAUSED, 403)
  if (mode === 'test') {
    await grantCredits(user.id, pack.id, `test_${randomUUID()}`)
    return { url: null }
  }
  const product = await stripeProduct(
    `sonoscope_${pack.id.toLowerCase()}`,
    `Sonoscope ${pack.name}: ${pack.credits} sample finds`,
    { pack: pack.id },
  )
  const price = await stripePrice(pack.lookupKey, () => ({
    currency: CURRENCY,
    unit_amount: pack.price,
    product,
    metadata: { pack: pack.id },
  }))
  const session = await stripe().checkout.sessions.create({
    mode: 'payment',
    integration_identifier: CHECKOUT_TAG.pack,
    customer: await customerFor(user),
    client_reference_id: user.id,
    line_items: [{ price, quantity: 1 }],
    allow_promotion_codes: true,
    metadata: { userId: user.id, pack: pack.id },
    success_url: `${appUrl}/account/plan?checkout={CHECKOUT_SESSION_ID}`,
    cancel_url: `${appUrl}/pricing?checkout=cancelled`,
  })
  if (!session.url) throw new BillingError('Stripe did not return a checkout page.', 502)
  return { url: session.url }
}

/** A paid credit-pack checkout: add its sample finds (once). */
async function applyPackSession(session: Stripe.Checkout.Session) {
  const userId = session.metadata?.userId ?? session.client_reference_id
  const pack = session.metadata?.pack
  if (session.mode !== 'payment' || session.payment_status !== 'paid' || !userId || !pack) return
  await grantCredits(userId, pack, session.id)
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
  if (session.mode === 'payment') return applyPackSession(session)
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
    configuration: await portalConfiguration(),
    return_url: `${appUrl}/account/plan`,
  })
  return session.url
}

let portalConfig: string | null = null

/**
 * The portal's settings, made here so it works on a new Stripe account: card,
 * invoices, billing details, and cancelling at the end of the paid period.
 * Changing plan stays on our pricing page, which handles upgrades and downgrades.
 */
async function portalConfiguration() {
  if (portalConfig) return portalConfig
  const VERSION = '1'
  const existing = await stripe().billingPortal.configurations.list({ active: true, limit: 100 })
  const ours = existing.data.find((c) => c.metadata?.app === 'sonoscope' && c.metadata?.version === VERSION)
  const config =
    ours ??
    (await stripe().billingPortal.configurations.create({
      name: 'Sonoscope',
      business_profile: { headline: 'Sonoscope: manage your plan and payments' },
      features: {
        payment_method_update: { enabled: true },
        invoice_history: { enabled: true },
        customer_update: { enabled: true, allowed_updates: ['email', 'address', 'name', 'tax_id'] },
        subscription_cancel: {
          enabled: true,
          mode: 'at_period_end',
          cancellation_reason: {
            enabled: true,
            options: ['too_expensive', 'missing_features', 'unused', 'switched_service', 'other'],
          },
        },
        subscription_update: { enabled: false },
      },
      metadata: { app: 'sonoscope', version: VERSION },
    }))
  portalConfig = config.id
  return config.id
}

/** Re-read the subscription behind an invoice, so a paid or failed renewal shows at once. */
async function applyInvoice(invoice: Stripe.Invoice) {
  const sub = invoice.parent?.subscription_details?.subscription
  if (!sub) return
  await applySubscription(await stripe().subscriptions.retrieve(typeof sub === 'string' ? sub : sub.id))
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
    // A pack paid by a delayed method (a bank debit…) completes unpaid and is granted
    // on async_payment_succeeded; applyPackSession only grants a paid session.
    case 'checkout.session.completed':
    case 'checkout.session.async_payment_succeeded': {
      if (event.data.object.mode === 'payment') {
        await applyPackSession(event.data.object)
        break
      }
      const sub = event.data.object.subscription
      if (sub) await applySubscription(await stripe().subscriptions.retrieve(typeof sub === 'string' ? sub : sub.id))
      break
    }
    case 'checkout.session.async_payment_failed':
      logger.warn('a delayed checkout payment failed', { session: event.data.object.id })
      break
    case 'invoice.paid':
    case 'invoice.payment_failed':
      await applyInvoice(event.data.object)
      break
    // Money coming back: worth a look by a person, so it goes in the log.
    case 'charge.refunded':
    case 'charge.dispute.created':
    case 'radar.early_fraud_warning.created':
      logger.warn(`Stripe: ${event.type}`, { id: event.data.object.id })
      break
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
    interval: plan === 'FREE' ? null : ((fresh.planInterval as Interval | null) ?? 'month'),
    credits: fresh.credits,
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
  return { mode: billingMode(), currency: CURRENCY, plans: PLAN_ORDER.map((p) => PLANS[p]), packs: CREDIT_PACKS }
}
