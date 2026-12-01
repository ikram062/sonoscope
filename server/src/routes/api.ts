import { Router } from "express";
import authRouter from "./auth.route";
import stemsRouter from "./stems.routes.js";

const router = Router();

router.use('/auth', authRouter)
router.use('/stems', stemsRouter)

export default router