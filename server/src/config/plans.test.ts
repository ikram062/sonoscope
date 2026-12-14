import { describe, it, expect } from 'vitest'
import { CREDIT_PACKS, packInfo, planInfo, PLANS, PLAN_ORDER } from './plans'

describe('planInfo', () => {
  it('falls back to the free plan', () => {
    expect(planInfo(null)).toBe(PLANS.FREE)
    expect(planInfo(undefined)).toBe(PLANS.FREE)
  })

  it('returns the requested plan', () => {
    expect(planInfo('PRODUCER')).toBe(PLANS.PRODUCER)
  })
})

describe('PLANS', () => {
  it('lists every plan once, cheapest first', () => {
    expect([...PLAN_ORDER].sort()).toEqual(Object.keys(PLANS).sort())
    const prices = PLAN_ORDER.map((id) => PLANS[id]!.price)
    expect(prices).toEqual([...prices].sort((a, b) => a - b))
  })
})

describe('yearly prices', () => {
  it('cost ten months, so two are free', () => {
    for (const id of PLAN_ORDER) expect(PLANS[id]!.annualPrice).toBe(PLANS[id]!.price * 10)
  })

  it('have their own Stripe price on every paid plan', () => {
    for (const id of PLAN_ORDER) expect(!!PLANS[id]!.annualLookupKey).toBe(PLANS[id]!.price > 0)
  })
})

describe('credit packs', () => {
  it('get cheaper per sample find as they get bigger', () => {
    const each = CREDIT_PACKS.map((p) => p.price / p.credits)
    expect(each).toEqual([...each].sort((a, b) => b - a))
  })

  it('are found by id, and unknown ids are not', () => {
    expect(packInfo(CREDIT_PACKS[0]!.id)).toBe(CREDIT_PACKS[0])
    expect(packInfo('NOPE')).toBeNull()
  })
})
