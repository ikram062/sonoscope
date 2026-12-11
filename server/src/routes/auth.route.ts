import { requireAuth } from "../middlewares/requireAuth.middleware";
import {
  getCurrentUserController,
  loginController,
  refreshTokenController,
  registerController,
} from "../controllers/auth.controller";
import { validateRequest } from "../middlewares/validateRequest.middleware";
import {
  loginSchema,
  refreshTokenSchema,
  registerSchema,
} from "../schemas/auth.schema";
import { rateLimit } from "../middlewares/rateLimit.middleware";
import { Router } from "express";

const authRouter = Router();

// Slows password guessing and signup spam; refresh runs in the background, so it gets more room.
const credentials = rateLimit(10, 15 * 60_000);
const refresh = rateLimit(60, 15 * 60_000);

authRouter.post(
  "/register",
  credentials,
  validateRequest(registerSchema),
  registerController
);
authRouter.post("/login", credentials, validateRequest(loginSchema), loginController);
authRouter.post(
  "/refreshtoken",
  refresh,
  validateRequest(refreshTokenSchema),
  refreshTokenController
);
authRouter.get("/", requireAuth, getCurrentUserController);

export default authRouter;
