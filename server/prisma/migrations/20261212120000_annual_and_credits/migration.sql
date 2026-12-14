-- Yearly plans, and credit packs: bought sample finds for when the month's run out.
ALTER TABLE "User"
  ADD COLUMN "planInterval" TEXT,
  ADD COLUMN "credits" INTEGER NOT NULL DEFAULT 0;

CREATE TABLE "CreditPurchase" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "ref" TEXT NOT NULL,
    "pack" TEXT NOT NULL,
    "credits" INTEGER NOT NULL,
    "amount" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "CreditPurchase_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "CreditPurchase_ref_key" ON "CreditPurchase"("ref");
CREATE INDEX "CreditPurchase_userId_idx" ON "CreditPurchase"("userId");
ALTER TABLE "CreditPurchase" ADD CONSTRAINT "CreditPurchase_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
