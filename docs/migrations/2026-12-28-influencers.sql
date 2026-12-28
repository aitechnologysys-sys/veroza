-- Influencer codes: influencers, the customers they bring and their free months.
-- Additive only (no change to existing tables or enums), so the app version
-- that is running during the deploy is unaffected. Safe to run twice.
-- Apply BEFORE starting the image that contains influencer codes
-- (with `psql -1`, like the other files).

-- CreateTable
CREATE TABLE IF NOT EXISTS "Influencer" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "percent" INTEGER NOT NULL,
    "firstRewardAt" INTEGER NOT NULL DEFAULT 5,
    "rewardEvery" INTEGER NOT NULL DEFAULT 10,
    "disabledAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Influencer_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "InfluencerReferral" (
    "id" TEXT NOT NULL,
    "influencerId" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "stripeSubscriptionId" TEXT NOT NULL,
    "percent" INTEGER NOT NULL,
    "firstPaidAt" TIMESTAMP(3),
    "countedAt" TIMESTAMP(3),
    "closedAt" TIMESTAMP(3),
    "closedReason" TEXT,
    "checkedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "InfluencerReferral_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "InfluencerReferral_influencerId_fkey" FOREIGN KEY ("influencerId") REFERENCES "Influencer"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "InfluencerReward" (
    "id" TEXT NOT NULL,
    "influencerId" TEXT NOT NULL,
    "step" INTEGER NOT NULL,
    "amount" INTEGER,
    "currency" TEXT,
    "givenAt" TIMESTAMP(3),
    "stripeTransactionId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "InfluencerReward_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "InfluencerReward_influencerId_fkey" FOREIGN KEY ("influencerId") REFERENCES "Influencer"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "Influencer_organizationId_key" ON "Influencer"("organizationId");

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "Influencer_code_key" ON "Influencer"("code");

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "InfluencerReferral_organizationId_key" ON "InfluencerReferral"("organizationId");

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "InfluencerReferral_stripeSubscriptionId_key" ON "InfluencerReferral"("stripeSubscriptionId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "InfluencerReferral_influencerId_idx" ON "InfluencerReferral"("influencerId");

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "InfluencerReward_influencerId_step_key" ON "InfluencerReward"("influencerId", "step");
