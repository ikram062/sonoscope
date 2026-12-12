import { Router } from "express";
import authRouter from "./auth.route";
import stemsRouter from "./stems.routes.js";
import analyzeRouter from "./analyze.routes.js";
import libraryRouter from "./library.routes.js";
import songRouter from "./song.routes.js";
import billingRouter from "./billing.routes.js";

const router = Router();

router.use('/auth', authRouter)
router.use('/stems', stemsRouter)
router.use('/analyze', analyzeRouter)
router.use('/library', libraryRouter)
router.use('/song', songRouter)
router.use('/billing', billingRouter)
router.get('/health', (_req, res) => {
    res.json({ status: 'ok' })
  })

export default router