import { Request, Response, NextFunction } from "express";
import jwt from "jsonwebtoken";
import prisma from "../db/prisma";
import { billingSelect } from "../services/billing.services";

export const requireAuth = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const authHeader = req.headers.authorization;
    const token = authHeader && authHeader.split(" ")[1];

    if (!token) {
      return res.status(401).json({ error: "Access token required" });
    }

    const payload = jwt.verify(token, process.env.JWT_SECRET!) as any;
    const user = await prisma.user.findUnique({
      where: { id: payload.id },
      select: billingSelect,
    });

    if (!user) {
      return res.status(401).json({ error: "User not found" });
    }

    req.user = user;
    next();
  } catch (error) {
    return res.status(403).json({ error: "Invalid or expired token" });
  }
};

/**
 * Signed in or not: sets req.user when a valid token comes, else goes on without one.
 * A token that is sent but invalid or expired still gets 403, so the app refreshes it
 * instead of quietly being treated as a visitor.
 */
export const optionalAuth = async (req: Request, res: Response, next: NextFunction) => {
  if (!req.headers.authorization) return next();
  return requireAuth(req, res, next);
};
