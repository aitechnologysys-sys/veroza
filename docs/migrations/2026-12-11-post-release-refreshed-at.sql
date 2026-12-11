-- YouTube video IDs (fix/youtube-data-deletion).
--
-- YouTube API Services policy: stored API data must be refreshed or deleted
-- within 30 days. The daily YouTube purge checks each stored video ID with
-- YouTube and records when here; IDs not refreshed for 30 days are cleared.
-- Additive and nullable; the old code ignores it.

-- AlterTable
ALTER TABLE "Post" ADD COLUMN IF NOT EXISTS "releaseRefreshedAt" TIMESTAMP(3);

-- Backfill: existing YouTube video IDs start their 30 days now; the first
-- daily pass refreshes them.
UPDATE "Post" p SET "releaseRefreshedAt" = CURRENT_TIMESTAMP
FROM "Integration" i
WHERE p."integrationId" = i.id
  AND i."providerIdentifier" = 'youtube'
  AND p."releaseId" IS NOT NULL
  AND p."releaseRefreshedAt" IS NULL;
