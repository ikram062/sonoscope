import { describe, it, expect, vi, beforeEach } from 'vitest'
import { PlanError, applySubscription, assertAllowance, billingMode, buyCredits, changePlan, monthStart, nextPlan, type BillingUser } from './billing.services'

// A fake database: unit tests never touch the real one. No STRIPE_SECRET_KEY, so Stripe is never called.
const db = vi.hoisted(() => ({
  user: { findFirst: vi.fn(), findUnique: vi.fn(), update: vi.fn() },
  usage: { count: vi.fn() },
}))
vi.mock('../db/prisma', () => ({ default: db }))

const user = (plan: BillingUser['plan']): BillingUser => ({
  id: 'u1', email: 'a@example.com', username: 'Ada', plan,
  stripeCustomerId: null, stripeSubscriptionId: null, planStatus: null, planRenewsAt: null, planCancelling: false,
  planInterval: null, credits: 0,
})

/** The parts of a Stripe subscription applySubscription reads. */
const subscription = (id: string, status: string, lookupKey: string) =>
  ({
    id, status, customer: 'cus_1', cancel_at_period_end: false, cancel_at: null,
    items: { data: [{ price: { lookup_key: lookupKey, metadata: {} }, current_period_end: 1_900_000_000 }] },
  }) as any

beforeEach(() => {
  vi.unstubAllEnvs()
  vi.stubEnv('STRIPE_SECRET_KEY', '')
  vi.stubEnv('PAYMENTS', 'test')
  vi.resetAllMocks()
})

describe('billingMode', () => {
  it('is off unless payments are switched on', () => {
    vi.stubEnv('PAYMENTS', '')
    expect(billingMode()).toBe('off')
    vi.stubEnv('STRIPE_SECRET_KEY', 'sk_test_x')
    expect(billingMode()).toBe('off')
    vi.stubEnv('PAYMENTS', 'stripe')
    expect(billingMode()).toBe('stripe')
  })

  it('never runs test mode in production', () => {
    vi.stubEnv('NODE_ENV', 'production')
    expect(billingMode()).toBe('off')
  })
})

describe('with payments off', () => {
  beforeEach(() => vi.stubEnv('PAYMENTS', ''))

  it('refuses to change plan or sell a pack', async () => {
    await expect(changePlan(user('FREE'), 'PRODUCER', 'http://x')).rejects.toThrow(/invite-only/)
    await expect(buyCredits(user('FREE'), 'PACK_20', 'http://x')).rejects.toThrow(/invite-only/)
    expect(db.user.update).not.toHaveBeenCalled()
  })

  it('suggests no upgrade or pack when a limit is hit', async () => {
    db.usage.count.mockResolvedValue(5)
    db.user.findUnique.mockResolvedValue({ credits: 0 })
    const err = await assertAllowance(user('FREE'), 'ANALYSIS').catch((e) => e)
    expect(err.upgrade).toBeNull()
    expect(err.message).not.toMatch(/upgrade|pack/)
  })
})

describe('assertAllowance', () => {
  it('lets a free user under the limit through', async () => {
    db.usage.count.mockResolvedValue(4)
    await expect(assertAllowance(user('FREE'), 'ANALYSIS')).resolves.toEqual({ credit: false })
  })

  it('stops a free user at the limit and suggests the next plan, or a credit pack', async () => {
    db.usage.count.mockResolvedValue(5)
    db.user.findUnique.mockResolvedValue({ credits: 0 })
    const err = await assertAllowance(user('FREE'), 'ANALYSIS').catch((e) => e)
    expect(err).toBeInstanceOf(PlanError)
    expect(err.upgrade).toBe('MUSIC_LOVER')
    expect(err.message).toMatch(/pack of sample finds/)
  })

  it('lets a sample find past the limit run on a bought credit', async () => {
    db.usage.count.mockResolvedValue(5)
    db.user.findUnique.mockResolvedValue({ credits: 3 })
    await expect(assertAllowance(user('FREE'), 'ANALYSIS')).resolves.toEqual({ credit: true })
  })

  it('never spends credits on stem separations', async () => {
    db.usage.count.mockResolvedValue(5)
    db.user.findUnique.mockResolvedValue({ credits: 3 })
    const err = await assertAllowance(user('FREE'), 'SEPARATION').catch((e) => e)
    expect(err).toBeInstanceOf(PlanError)
    expect(err.message).not.toMatch(/pack/)
  })

  it('never limits Producer', async () => {
    await expect(assertAllowance(user('PRODUCER'), 'SEPARATION')).resolves.toEqual({ credit: false })
    expect(db.usage.count).not.toHaveBeenCalled()
  })
})

describe('applySubscription', () => {
  it('gives the user the plan they pay for', async () => {
    db.user.findFirst.mockResolvedValue({ id: 'u1', stripeSubscriptionId: null })
    await applySubscription(subscription('sub_1', 'active', 'sonoscope_producer_monthly_v1'))
    expect(db.user.update.mock.calls[0]![0].data).toMatchObject({ plan: 'PRODUCER', stripeSubscriptionId: 'sub_1' })
  })

  it('knows a yearly price, and keeps the interval', async () => {
    db.user.findFirst.mockResolvedValue({ id: 'u1', stripeSubscriptionId: null })
    const sub = subscription('sub_1', 'active', 'sonoscope_music_lover_yearly_v1')
    sub.items.data[0].price.recurring = { interval: 'year' }
    await applySubscription(sub)
    expect(db.user.update.mock.calls[0]![0].data).toMatchObject({ plan: 'MUSIC_LOVER', planInterval: 'year' })
  })

  it('drops the user to Free when their subscription ends', async () => {
    db.user.findFirst.mockResolvedValue({ id: 'u1', stripeSubscriptionId: 'sub_1' })
    await applySubscription(subscription('sub_1', 'canceled', 'sonoscope_producer_monthly_v1'))
    expect(db.user.update.mock.calls[0]![0].data).toMatchObject({ plan: 'FREE', stripeSubscriptionId: null })
  })

  it('ignores an old subscription ending after a newer one replaced it', async () => {
    db.user.findFirst.mockResolvedValue({ id: 'u1', stripeSubscriptionId: 'sub_new' })
    await applySubscription(subscription('sub_old', 'canceled', 'sonoscope_music_lover_monthly_v1'))
    expect(db.user.update).not.toHaveBeenCalled()
  })
})

describe('nextPlan', () => {
  it('suggests the plan above, and nothing above the top', () => {
    expect(nextPlan('FREE')).toBe('MUSIC_LOVER')
    expect(nextPlan('PRODUCER')).toBeNull()
  })
})

describe('monthStart', () => {
  it('is the 1st of the month in UTC, whatever the time of day', () => {
    expect(monthStart(new Date('2026-03-31T23:59:59Z')).toISOString()).toBe('2026-03-01T00:00:00.000Z')
  })
})
