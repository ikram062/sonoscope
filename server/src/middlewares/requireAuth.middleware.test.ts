import { describe, it, expect, vi, beforeEach } from 'vitest'
import jwt from 'jsonwebtoken'
import { requireAuth } from './requireAuth.middleware'

const findUnique = vi.hoisted(() => vi.fn())
vi.mock('../db/prisma', () => ({ default: { user: { findUnique } } }))

async function run(authorization?: string) {
  const req = { headers: { authorization } } as any
  const res = { status: vi.fn().mockReturnThis(), json: vi.fn() }
  const next = vi.fn()
  await requireAuth(req, res as any, next)
  return { req, res, next }
}

const bearer = (secret = 'test-secret') => `Bearer ${jwt.sign({ id: 'u1' }, secret)}`

beforeEach(() => {
  vi.stubEnv('JWT_SECRET', 'test-secret')
  findUnique.mockReset()
})

describe('requireAuth', () => {
  it('answers 401 without a token', async () => {
    const { res, next } = await run()
    expect(res.status).toHaveBeenCalledWith(401)
    expect(next).not.toHaveBeenCalled()
  })

  it('answers 403 for a token signed with another secret', async () => {
    const { res, next } = await run(bearer('wrong'))
    expect(res.status).toHaveBeenCalledWith(403)
    expect(next).not.toHaveBeenCalled()
  })

  it('answers 401 when the user no longer exists', async () => {
    findUnique.mockResolvedValue(null)
    const { res, next } = await run(bearer())
    expect(res.status).toHaveBeenCalledWith(401)
    expect(next).not.toHaveBeenCalled()
  })

  it('puts the user on the request', async () => {
    findUnique.mockResolvedValue({ id: 'u1' })
    const { req, next } = await run(bearer())
    expect(req.user).toEqual({ id: 'u1' })
    expect(next).toHaveBeenCalledOnce()
  })
})
