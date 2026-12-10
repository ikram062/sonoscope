import { describe, it, expect, vi, beforeEach } from 'vitest'
import bcrypt from 'bcrypt'
import jwt from 'jsonwebtoken'
import { login, refreshToken, register } from './auth.service'

// A fake database: unit tests never touch the real one.
const db = vi.hoisted(() => ({ findUnique: vi.fn(), create: vi.fn() }))
vi.mock('../db/prisma', () => ({ default: { user: db } }))

const user = {
  id: 'u1',
  username: 'Ada',
  email: 'a@example.com',
  password: bcrypt.hashSync('secret1', 4),
}

beforeEach(() => {
  vi.stubEnv('JWT_SECRET', 'test-secret')
  vi.stubEnv('REFRESH_TOKEN_SECRET', 'test-refresh-secret')
  db.findUnique.mockReset()
  db.create.mockReset()
})

describe('register', () => {
  it('stores a hashed password and never returns it', async () => {
    db.findUnique.mockResolvedValue(null)
    db.create.mockImplementation(async ({ data }) => ({ id: 'u1', ...data }))

    const result = await register('Ada', 'a@example.com', 'secret1')

    const stored = db.create.mock.calls[0]![0].data.password
    expect(stored).not.toBe('secret1')
    expect(await bcrypt.compare('secret1', stored)).toBe(true)
    expect(result.user).not.toHaveProperty('password')
  })

  it('refuses a used email', async () => {
    db.findUnique.mockResolvedValueOnce(user)
    await expect(register('Bob', user.email, 'secret1')).rejects.toThrow('Email already used')
    expect(db.create).not.toHaveBeenCalled()
  })

  it('refuses the second of two sign-ups at once', async () => {
    db.findUnique.mockResolvedValueOnce(null).mockResolvedValueOnce(null).mockResolvedValueOnce(user)
    db.create.mockRejectedValue(Object.assign(new Error('Unique constraint failed'), { code: 'P2002' }))
    await expect(register('Bob', user.email, 'secret1')).rejects.toThrow('Email already used')
  })

  it('refuses a used username', async () => {
    db.findUnique.mockResolvedValueOnce(null).mockResolvedValueOnce(user)
    await expect(register(user.username, 'b@example.com', 'secret1')).rejects.toThrow('Username already used')
    expect(db.create).not.toHaveBeenCalled()
  })
})

describe('login', () => {
  it('returns tokens for the right password', async () => {
    db.findUnique.mockResolvedValue(user)

    const result = await login(user.email, 'secret1')

    expect(jwt.verify(result.tokens.accessToken, 'test-secret')).toMatchObject({ id: 'u1' })
    expect(result.user).not.toHaveProperty('password')
  })

  it('refuses a wrong password', async () => {
    db.findUnique.mockResolvedValue(user)
    await expect(login(user.email, 'wrong')).rejects.toThrow('Invalid credentials')
  })

  it('gives the same error for an unknown email', async () => {
    db.findUnique.mockResolvedValue(null)
    await expect(login('x@example.com', 'secret1')).rejects.toThrow('Invalid credentials')
  })
})

describe('refreshToken', () => {
  it('issues new tokens for a valid refresh token', async () => {
    db.findUnique.mockResolvedValue(user)
    const result = await refreshToken(jwt.sign({ userId: 'u1' }, 'test-refresh-secret'))
    expect(result.tokens.accessToken).toBeTruthy()
    expect(db.findUnique).toHaveBeenCalledWith({ where: { id: 'u1' } })
  })

  it('refuses an access-token secret', async () => {
    await expect(refreshToken(jwt.sign({ userId: 'u1' }, 'test-secret'))).rejects.toThrow('invalid signature')
  })
})
