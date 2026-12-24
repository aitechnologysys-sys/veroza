-- Client approvals: who has to say yes before a post goes out, and the history
-- of what they said. A waiting post is a DRAFT in "Post", which doesn't change.
-- Additive only (two new tables), so the app version that is running during the
-- deploy is unaffected. Safe to run twice.
-- Apply BEFORE starting the image that contains client approvals
-- (with `psql -1`, like the other files).

-- CreateEnum
DO $do$ BEGIN
    CREATE TYPE "PostApprovalStatus" AS ENUM ('NOT_ASKED', 'SAVING', 'WAITING', 'CHANGES', 'APPROVED', 'MISSED', 'OFF');
EXCEPTION WHEN duplicate_object THEN NULL; END $do$;

-- CreateEnum
DO $do$ BEGIN
    CREATE TYPE "PostApprovalEventType" AS ENUM ('ASKED', 'APPROVED', 'CHANGES', 'MOVED', 'OFF');
EXCEPTION WHEN duplicate_object THEN NULL; END $do$;

-- CreateTable
CREATE TABLE IF NOT EXISTS "PostApproval" (
    "id" TEXT NOT NULL,
    "postId" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "status" "PostApprovalStatus" NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "fingerprint" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PostApproval_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "PostApproval_postId_fkey" FOREIGN KEY ("postId") REFERENCES "Post"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "PostApproval_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "PostApprovalEvent" (
    "id" TEXT NOT NULL,
    "approvalId" TEXT NOT NULL,
    "type" "PostApprovalEventType" NOT NULL,
    "version" INTEGER NOT NULL,
    "userId" TEXT,
    "name" TEXT,
    "note" TEXT,
    "content" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PostApprovalEvent_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "PostApprovalEvent_approvalId_fkey" FOREIGN KEY ("approvalId") REFERENCES "PostApproval"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "PostApproval_postId_key" ON "PostApproval"("postId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "PostApproval_organizationId_idx" ON "PostApproval"("organizationId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "PostApprovalEvent_approvalId_createdAt_idx" ON "PostApprovalEvent"("approvalId", "createdAt");
