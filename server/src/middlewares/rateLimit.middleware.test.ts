import { describe, expect, it, vi } from 'vitest'
import { rateLimit } from './rateLimit.middleware'

const run = (mw: ReturnType<typeof rateLimit>, ip = '1.1.1.1') => {
  const res: any = { set: vi.fn(), status: vi.fn().mockReturnThis(), json: vi.fn() }
  const next = vi.fn()
  mw({ ip } as any, res, next)
  return { res, next }
}

describe('rateLimit', () => {
  it('allows up to max, then answers 429, per IP', () => {
    const mw = rateLimit(2, 60_000)
    expect(run(mw).next).toHaveBeenCalled()
    expect(run(mw).next).toHaveBeenCalled()
    const blocked = run(mw)
    expect(blocked.next).not.toHaveBeenCalled()
    expect(blocked.res.status).toHaveBeenCalledWith(429)
    expect(run(mw, '2.2.2.2').next).toHaveBeenCalled()
  })
})
