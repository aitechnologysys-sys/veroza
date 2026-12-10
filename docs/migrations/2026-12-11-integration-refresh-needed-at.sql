-- YouTube data deletion (fix/youtube-data-deletion).
--
-- When a channel's refresh fails, the purge job needs to know how long it has
-- been waiting for a reconnect: YouTube channels left disconnected for more
-- than 7 days are deleted. Additive and nullable; the old code ignores it.

-- AlterTable
ALTER TABLE "Integration" ADD COLUMN IF NOT EXISTS "refreshNeededAt" TIMESTAMP(3);

-- Backfill: channels already waiting start their 7 days now rather than being
-- purged the moment the job first runs.
UPDATE "Integration" SET "refreshNeededAt" = CURRENT_TIMESTAMP
WHERE "refreshNeeded" = true AND "refreshNeededAt" IS NULL;

-- CreateIndex
CREATE INDEX IF NOT EXISTS "Integration_refreshNeededAt_idx" ON "Integration"("refreshNeededAt");
