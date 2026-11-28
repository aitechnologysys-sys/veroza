-- Founding offer: one table for the 100 founding seats.
-- Additive only (no change to existing tables or enums), so the app version
-- that is running during the deploy is unaffected. Safe to run twice.
-- Apply BEFORE starting the image that contains the founding offer
-- (with `psql -1`, like the other files).

-- CreateTable
CREATE TABLE IF NOT EXISTS "FoundingSeat" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "stripeSubscriptionId" TEXT,
    "reservedUntil" TIMESTAMP(3),
    "heldAt" TIMESTAMP(3),
    "confirmedAt" TIMESTAMP(3),
    "releasedAt" TIMESTAMP(3),
    "filledAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "FoundingSeat_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "FoundingSeat_organizationId_key" ON "FoundingSeat"("organizationId");

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "FoundingSeat_stripeSubscriptionId_key" ON "FoundingSeat"("stripeSubscriptionId");
