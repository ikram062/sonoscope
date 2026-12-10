import { describe, it, expect, vi, beforeEach } from 'vitest'
import { PlanError, applySubscription, assertAllowance, monthStart, nextPlan, type BillingUser } from './billing.services'

// A fake database: unit tests never touch the real one. No STRIPE_SECRET_KEY, so Stripe is never called.
const db = vi.hoisted(() => ({
  user: { findFirst: vi.fn(), update: vi.fn() },
  usage: { count: vi.fn() },
}))
vi.mock('../db/prisma', () => ({ default: db }))

const user = (plan: BillingUser['plan']): BillingUser => ({
  id: 'u1', email: 'a@example.com', username: 'Ada', plan,
  stripeCustomerId: null, stripeSubscriptionId: null, planStatus: null, planRenewsAt: null, planCancelling: false,
})

/** The parts of a Stripe subscription applySubscription reads. */
const subscription = (id: string, status: string, lookupKey: string) =>
  ({
    id, status, customer: 'cus_1', cancel_at_period_end: false, cancel_at: null,
    items: { data: [{ price: { lookup_key: lookupKey, metadata: {} }, current_period_end: 1_900_000_000 }] },
  }) as any

beforeEach(() => {
  vi.stubEnv('STRIPE_SECRET_KEY', '')
  vi.resetAllMocks()
})

describe('assertAllowance', () => {
  it('lets a free user under the limit through', async () => {
    db.usage.count.mockResolvedValue(4)
    await expect(assertAllowance(user('FREE'), 'ANALYSIS')).resolves.toBeUndefined()
  })

  it('stops a free user at the limit and suggests the next plan', async () => {
    db.usage.count.mockResolvedValue(5)
    const err = await assertAllowance(user('FREE'), 'ANALYSIS').catch((e) => e)
    expect(err).toBeInstanceOf(PlanError)
    expect(err.upgrade).toBe('MUSIC_LOVER')
  })

  it('never limits Producer', async () => {
    await expect(assertAllowance(user('PRODUCER'), 'SEPARATION')).resolves.toBeUndefined()
    expect(db.usage.count).not.toHaveBeenCalled()
  })
})

describe('applySubscription', () => {
  it('gives the user the plan they pay for', async () => {
    db.user.findFirst.mockResolvedValue({ id: 'u1', stripeSubscriptionId: null })
    await applySubscription(subscription('sub_1', 'active', 'sonoscope_producer_monthly_v1'))
    expect(db.user.update.mock.calls[0]![0].data).toMatchObject({ plan: 'PRODUCER', stripeSubscriptionId: 'sub_1' })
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
