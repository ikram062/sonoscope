import express, { type NextFunction, type Request, type Response } from 'express'
import path from 'node:path'
import helmet from 'helmet'
import compression from 'compression'
import cors from 'cors'
import morgan from 'morgan'
import router from './routes/api'
import { webhook } from './routes/billing.routes.js'
import 'dotenv/config'

const app = express()
const webDist = process.env.SONOSCOPE_WEB_DIST

// Behind a proxy or load balancer (TRUST_PROXY=1, or its address), req.ip is the visitor's
// own address: the free trial counts visitors by it.
if (process.env.TRUST_PROXY) {
  const v = process.env.TRUST_PROXY
  app.set('trust proxy', /^\d+$/.test(v) ? Number(v) : v === 'true' ? true : v)
}

app.use(helmet(webDist ? {
  contentSecurityPolicy: {
    directives: {
      imgSrc: ["'self'", 'data:', 'blob:', 'https:'],
      mediaSrc: ["'self'", 'blob:', 'https:'],
    },
  },
} : {}))
// Stripe signs the raw body: this must come before express.json().
app.use('/api/billing/webhook', webhook)
app.use(express.json())
app.use(compression())
app.use(cors())
app.use(morgan('dev'))
app.use(express.urlencoded({ extended: true }));

app.use('/api', router)

app.get('/healthz', (_req, res) => res.json({ ok: true }))

if (webDist) {
  app.use('/api', (_req, res) => res.status(404).json({ message: 'API route not found.' }))
  app.use(express.static(webDist))
  app.get('/{*path}', (_req, res) => res.sendFile(path.join(webDist, 'index.html')))
}

// Anything a route throws: log it here and answer JSON, so the app shows a server
// error instead of mistaking Express's HTML error page for a server that is down.
app.use((err: unknown, _req: Request, res: Response, next: NextFunction) => {
  if (res.headersSent) return next(err)
  console.error(err)
  const { status, expose, message } = (err ?? {}) as { status?: number; expose?: boolean; message?: string }
  const code = typeof status === 'number' && status >= 400 && status < 600 ? status : 500
  // Client errors from Express's own parsers (413 too large, 400 bad JSON) say what was wrong.
  res.status(code).json({
    message: code < 500 && expose && message ? message : 'The server hit an error. Its terminal has the details.',
  })
})

export default app
