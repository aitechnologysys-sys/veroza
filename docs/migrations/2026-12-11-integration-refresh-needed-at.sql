-- YouTube data deletion (fix/youtube-data-deletion).
--
-- When a channel's refresh fails, the purge job needs to know how long it has
-- been waiting for a reconnect: YouTube channels left disconnected for more
-- than 7 days are deleted. Additive and nullable; the old code ignores it.

-- AlterTable
ALTER TABLE "Integration" ADD COLUMN IF NOT EXISTS "refreshNeededAt" TIMESTAMP(3);

-- No backfill. Channels already waiting have no refreshNeededAt; the purge
-- job's first pass starts their 7 days and tells the Workspace, and never
-- deletes a channel whose window has not started.

-- CreateIndex
CREATE INDEX IF NOT EXISTS "Integration_refreshNeededAt_idx" ON "Integration"("refreshNeededAt");

-- When channel metadata was last fetched from the platform. The purge job
-- deletes a YouTube channel whose metadata is more than 24 days old.
ALTER TABLE "Integration" ADD COLUMN IF NOT EXISTS "metadataRefreshedAt" TIMESTAMP(3);

-- Backfill: existing YouTube channels start their 24 days now; the first
-- daily pass refreshes them.
UPDATE "Integration" SET "metadataRefreshedAt" = CURRENT_TIMESTAMP
WHERE "providerIdentifier" = 'youtube' AND "metadataRefreshedAt" IS NULL;

-- When the Workspace was warned that a YouTube channel's metadata has not been
-- refreshed for 17 days (deleted at 24). Cleared by the next refresh.
ALTER TABLE "Integration" ADD COLUMN IF NOT EXISTS "metadataWarnedAt" TIMESTAMP(3);
