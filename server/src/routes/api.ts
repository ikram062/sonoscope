import { Router } from "express";
import authRouter from "./auth.route";
import stemsRouter from "./stems.routes.js";
import analyzeRouter from "./analyze.routes.js";
import libraryRouter from "./library.routes.js";

const router = Router();

router.use('/auth', authRouter)
router.use('/stems', stemsRouter)
router.use('/analyze', analyzeRouter)
router.use('/library', libraryRouter)

export default router