-- Two-step login: the authenticator secret (encrypted) and the backup codes
-- (hashed) of people who turned it on.
-- Additive only (one new table), so the app version that is running during the
-- deploy is unaffected. Safe to run twice.
-- Apply BEFORE starting the image that contains two-step login
-- (with `psql -1`, like the other files).

-- CreateTable
CREATE TABLE IF NOT EXISTS "UserTwoStep" (
    "userId" TEXT NOT NULL,
    "secret" TEXT NOT NULL,
    "enabledAt" TIMESTAMP(3),
    "lastUsedStep" INTEGER,
    "backupCodes" TEXT[],
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "attemptsSince" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "UserTwoStep_pkey" PRIMARY KEY ("userId"),
    CONSTRAINT "UserTwoStep_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
