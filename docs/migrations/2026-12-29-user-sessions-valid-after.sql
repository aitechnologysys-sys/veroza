-- Sign out everywhere: logins made before this moment are refused. Empty means
-- all logins are fine. Same column as upstream Postiz (6e0a37db, 7 Dec 2026).
-- Additive only (one empty column), so the app version that is running during
-- the deploy is unaffected. Safe to run twice.
-- Apply BEFORE starting the image that contains it (with `psql -1`, like the
-- other files).

-- AlterTable
ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "sessionsValidAfter" TIMESTAMP(3);
