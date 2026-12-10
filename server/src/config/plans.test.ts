import { describe, it, expect } from 'vitest'
import { planInfo, PLANS, PLAN_ORDER } from './plans'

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
