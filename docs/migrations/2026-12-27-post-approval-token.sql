-- Client approvals: the secret part of the link a client answers with. A plain
-- preview link (/p/<post id>) can no longer approve a post.
-- Additive only (one column the database fills in itself), so the app version that
-- is running during the deploy is unaffected. Safe to run twice.
-- Apply BEFORE starting the image that contains it (with `psql -1`, like the
-- other files). Posts that wait already get a new link: copy it again from the
-- approval panel.

-- AlterTable
ALTER TABLE "PostApproval" ADD COLUMN IF NOT EXISTS "token" TEXT DEFAULT (gen_random_uuid())::text;

UPDATE "PostApproval" SET "token" = gen_random_uuid()::text WHERE "token" IS NULL;

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "PostApproval_token_key" ON "PostApproval"("token");
