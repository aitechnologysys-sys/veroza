-- Disconnected channels: erase the password, key or cookies the user typed in.
-- Disconnecting used to blank the tokens but keep "customInstanceDetails". The
-- new code clears it, but only for channels disconnected from then on.
-- Changes data, not the schema, and cannot be undone. Safe to run twice.
-- Apply AFTER the image that contains the fix is running (with `psql -1`, like
-- the other files): until then the old code keeps leaving passwords behind.

-- Also clears the md5 hashes account deletion leaves in this column. Nothing
-- reads them: a returning channel is matched by "rootInternalId".
UPDATE "Integration" SET "customInstanceDetails" = NULL
WHERE "deletedAt" IS NOT NULL AND "customInstanceDetails" IS NOT NULL;
