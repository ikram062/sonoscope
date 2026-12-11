import type { NextFunction, Request, Response } from 'express'

// shortcut: counts live in this process's memory, so they reset on restart and aren't shared
// between instances; move to Redis if the server ever runs on more than one.
/** At most `max` requests per visitor (by IP) per `windowMs`; the rest get 429. */
export function rateLimit(max: number, windowMs: number) {
  const hits = new Map<string, { count: number; resetAt: number }>()
  return (req: Request, res: Response, next: NextFunction) => {
    const now = Date.now()
    if (hits.size > 10_000) for (const [k, v] of hits) if (v.resetAt <= now) hits.delete(k)
    const key = req.ip ?? req.socket.remoteAddress ?? 'unknown'
    const entry = hits.get(key)
    if (!entry || entry.resetAt <= now) {
      hits.set(key, { count: 1, resetAt: now + windowMs })
      return next()
    }
    if (++entry.count > max) {
      res.set('Retry-After', String(Math.ceil((entry.resetAt - now) / 1000)))
      res.status(429).json({ success: false, message: 'Too many attempts. Try again in a few minutes.' })
      return
    }
    next()
  }
}
