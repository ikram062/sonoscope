import { User } from "@prisma/client";
import type { BillingUser } from "../services/billing.services";

declare global {
  namespace Express {
    interface Request {
      /** The signed-in user, with what billing needs (requireAuth). */
      user?: BillingUser;
    }
  }
}

export interface Payload {
  id: String;
  username: String;
  email: String;
}
