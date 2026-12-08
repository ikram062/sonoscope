-- Subscription plans: the user's plan and Stripe subscription, and what they've used.
CREATE TYPE "Plan" AS ENUM ('FREE', 'MUSIC_LOVER', 'PRODUCER');
CREATE TYPE "UsageKind" AS ENUM ('ANALYSIS', 'SEPARATION');

ALTER TABLE "User"
  ADD COLUMN "plan" "Plan" NOT NULL DEFAULT 'FREE',
  ADD COLUMN "stripeCustomerId" TEXT,
  ADD COLUMN "stripeSubscriptionId" TEXT,
  ADD COLUMN "planStatus" TEXT,
  ADD COLUMN "planRenewsAt" TIMESTAMP(3),
  ADD COLUMN "planCancelling" BOOLEAN NOT NULL DEFAULT false;

CREATE UNIQUE INDEX "User_stripeCustomerId_key" ON "User"("stripeCustomerId");
CREATE UNIQUE INDEX "User_stripeSubscriptionId_key" ON "User"("stripeSubscriptionId");

CREATE TABLE "Usage" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "kind" "UsageKind" NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "Usage_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "Usage_userId_kind_createdAt_idx" ON "Usage"("userId", "kind", "createdAt");
ALTER TABLE "Usage" ADD CONSTRAINT "Usage_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
