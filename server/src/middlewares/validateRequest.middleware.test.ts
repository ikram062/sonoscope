import { describe, it, expect, vi } from 'vitest'
import { validateRequest } from './validateRequest.middleware'
import { loginSchema } from '../schemas/auth.schema'

vi.mock('../config/logger', () => ({ default: { warn: vi.fn(), error: vi.fn() } }))

function run(body: object) {
  const res = { status: vi.fn().mockReturnThis(), json: vi.fn() }
  const next = vi.fn()
  validateRequest(loginSchema)({ body, path: '/login' } as any, res as any, next)
  return { res, next }
}

describe('validateRequest', () => {
  it('passes a valid request on', () => {
    const { res, next } = run({ email: 'a@example.com', password: 'secret1' })
    expect(next).toHaveBeenCalledOnce()
    expect(res.status).not.toHaveBeenCalled()
  })

  it('answers 422 with the errors for each field', () => {
    const { res, next } = run({ email: 'nope', password: '' })
    expect(next).not.toHaveBeenCalled()
    expect(res.status).toHaveBeenCalledWith(422)
    expect(res.json.mock.calls[0]![0].errors).toEqual({
      'body.email': ['Invalid email format'],
      'body.password': ['Password is required'],
    })
  })
})
