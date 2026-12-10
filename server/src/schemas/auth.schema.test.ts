import { describe, it, expect } from 'vitest'
import { loginSchema, refreshTokenSchema, registerSchema } from './auth.schema'

const valid = { email: 'a@example.com', password: 'secret1', username: 'Ada' }
const register = (change: object) => registerSchema.safeParse({ body: { ...valid, ...change } })

describe('registerSchema', () => {
  it('accepts a valid body', () => {
    expect(register({}).success).toBe(true)
  })

  it.each([
    ['a bad email', { email: 'not-an-email' }],
    ['a 5-character password', { password: '12345' }],
    ['a 101-character password', { password: 'x'.repeat(101) }],
    ['an empty username', { username: '' }],
  ])('rejects %s', (_name, change) => {
    expect(register(change).success).toBe(false)
  })

  it('trims the username', () => {
    expect(register({ username: '  Ada  ' }).data?.body.username).toBe('Ada')
  })
})

describe('loginSchema', () => {
  it('requires a password', () => {
    expect(loginSchema.safeParse({ body: { email: valid.email, password: '' } }).success).toBe(false)
  })
})

describe('refreshTokenSchema', () => {
  it('requires a token', () => {
    expect(refreshTokenSchema.safeParse({ body: { token: '' } }).success).toBe(false)
  })
})
