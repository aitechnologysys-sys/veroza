# YouTube data deletion: staging test plan

> **⚠️ Staging only. Never run any of this on production.**
> `purge_now` terminates and restarts the live `youtube-data-purge-workflow`, and
> the synthetic `Errors` insert writes fake rows into the database. Both are test
> tools for the staging VPS. On production, the purge runs on its own daily
> schedule; to check it there, use only the read-only
> `temporal workflow describe` and the verification SELECTs.

Tests the YouTube API data deletion flow end to end with a real test channel:
(1) disconnect in the app, (2) revoke at Google then run the purge, (3) account
deletion. Background on what is deleted and why: [youtube-data-deletion.md](./youtube-data-deletion.md).

Container names (`postaryx`, `postaryx-postgres`, `postaryx-redis`,
`temporal-admin-tools`) come from `docker-compose.dev.yaml`, which staging uses
for Temporal. If `docker ps` on the server shows other names, swap them in.

Run every command on the staging server, from the app checkout that holds its `.env`.

## Running it on a local dev machine

The same plan works against the local stack from `docker-compose.dev.yaml`. On a
dev machine, `purge_now` and the synthetic `Errors` insert are fine to use. Only
these parts change:

| Staging | Local |
|---|---|
| Run on the server | Run from the repo root (the checkout with `.env`) |
| Apps run under pm2 in the `postaryx` container | Apps run with `pnpm dev:backend`, `pnpm dev:orchestrator`, `pnpm dev:frontend`. Send each one's output to a file, e.g. `pnpm dev:orchestrator > /tmp/orchestrator.log 2>&1` |
| `plogs` / `blogs` read pm2 logs | Use the versions below, which grep those files |
| Migration file 6 applied by the deploy | Apply it yourself: README step 4 with `2026-12-11-integration-refresh-needed-at.sql`. It is safe to run after `pnpm prisma-db-push` (it uses `IF NOT EXISTS`, and its backfill is the part `db push` does not do) |
| Containers `postaryx-postgres`, `postaryx-redis`, `temporal-admin-tools` | Same names: they come from `docker-compose.dev.yaml` |
| Redis may need `-a "$REDIS_PASSWORD"` | No password by default (`REDIS_URL=redis://localhost:6379`) |

```bash
plogs() { sed 's/\x1b\[[0-9;]*m//g' /tmp/orchestrator.log | grep -E 'youtube_(data_deleted|daily_purge|disconnect_deletion_deferred)'; }
blogs() { sed 's/\x1b\[[0-9;]*m//g' /tmp/backend.log      | grep -E 'youtube_(data_deleted|disconnect_deletion_deferred)'; }
```

**Google OAuth.** Google calls back to `${FRONTEND_URL}/integrations/social/youtube`.
That exact URI must be listed under **Authorized redirect URIs** on the OAuth
client in `YOUTUBE_CLIENT_ID`. `FRONTEND_URL` has to be reachable from your
browser: `localhost:4200`, or the tunnel hostname if you use one, with the tunnel
running. If the app is in Testing mode, the test Google account must be a test
user.

**Expect a first purge pass at startup.** Starting the orchestrator starts the
workflow, which runs one pass straight away. Any YouTube channel already
disconnected in your local database is turned into a tombstone then
(`"reason":"safety_net"`).

## 0. Setup (once)

**Before you start:**
- Staging runs the merged `fix/youtube-data-deletion` image.
- Migration file 6 is applied on the staging database: the README step-2 query shows `f6 = t`.
- `docker exec temporal-admin-tools temporal workflow describe --workflow-id youtube-data-purge-workflow` shows `Running`.
- You have a test Google account that owns a test YouTube channel. If the OAuth app is in Testing mode, that account must be listed as a test user.
- For scenario 3 you also need a second, throwaway Postaryx login that owns its own workspace, has no live subscription and is its only member. Account deletion removes every workspace that user owns.

**Shell helpers:**
```bash
q() { docker exec -i postaryx-postgres sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -v ON_ERROR_STOP=1 -P pager=off'; }
qv() { q <<SQL
\set iid '$IID'
\set org '$ORG'
\set cid '$CID'
\set vid '$VID'
$(cat)
SQL
}
plogs() { docker exec postaryx /usr/local/bin/pm2 logs orchestrator --lines 400 --nostream --raw | grep -E 'youtube_(data_deleted|daily_purge|disconnect_deletion_deferred)'; }
blogs() { docker exec postaryx /usr/local/bin/pm2 logs backend   --lines 400 --nostream --raw | grep -E 'youtube_(data_deleted|disconnect_deletion_deferred)'; }
```

**Trigger the purge workflow on demand.** The workflow runs one pass, then sleeps 24 hours. Starting a fresh run under the same id makes the pass happen now. It also moves the next daily pass to 24 hours from now, which doesn't matter on staging.
```bash
purge_now() {   # STAGING ONLY: restarts the live purge workflow
  docker exec temporal-admin-tools temporal workflow terminate \
    --workflow-id youtube-data-purge-workflow --reason "staging test: run purge now"
  docker exec temporal-admin-tools temporal workflow start \
    --type youtubeDataPurgeWorkflow --task-queue main \
    --workflow-id youtube-data-purge-workflow
}
purge_now
# The pass is finished when ActivityTaskCompleted appears (seconds to minutes):
docker exec temporal-admin-tools temporal workflow show --workflow-id youtube-data-purge-workflow
plogs | tail -3   # last line: {"event":"youtube_daily_purge","purged":…,"flagged":…,"circuitOpen":false,…}
```
Check `workflow describe` afterwards: it must show `Running` (sleeping). If you ever leave it terminated, restarting `postaryx` registers it again.

## Seed and snapshot (before each scenario)

1. Connect the test channel in the app: Add Channel → YouTube.
2. Publish one real **private** video to it, so a post has a `releaseId` and `releaseURL`.
3. Schedule one more post for next week, so there's an unpublished post too.
4. Find the ids:
   ```bash
   q <<'SQL'
   SELECT id, "organizationId", "internalId", name, "deletedAt"
   FROM "Integration" WHERE "providerIdentifier"='youtube' AND "deletedAt" IS NULL
   ORDER BY "createdAt" DESC LIMIT 5;
   SQL
   export IID=<integration id>  ORG=<organizationId>  CID=<internalId = YouTube channel id>
   # The published video's id, to find the publish notice that quotes it:
   export VID=$(qv <<'SQL' | sed -n 3p | tr -d ' '
   SELECT "releaseId" FROM "Post" WHERE "integrationId" = :'iid' AND "releaseId" IS NOT NULL LIMIT 1;
   SQL
   )
   ```
5. Add a synthetic `Errors` row, since a real YouTube failure is hard to force (**staging only, never production**):
   ```bash
   qv <<'SQL'
   INSERT INTO "Errors"(id, message, platform, "organizationId", "postId", body, "updatedAt")
   SELECT gen_random_uuid(), 'staging deletion test', 'youtube', :'org', id, '{}', now()
   FROM "Post" WHERE "integrationId" = :'iid' ORDER BY "createdAt" LIMIT 1;
   SQL
   ```
6. **Capture the tokens to a private file** for the revocation check. They're erased from the database at deletion, so this is the only copy.
   ```bash
   umask 077
   qv <<'SQL' > /tmp/yt-test-tokens.txt
   \pset tuples_only on
   \pset format unaligned
   SELECT token, "refreshToken" FROM "Integration" WHERE id = :'iid';
   SQL
   AT=$(cut -d'|' -f1 /tmp/yt-test-tokens.txt); RT=$(cut -d'|' -f2 /tmp/yt-test-tokens.txt)
   set -a; . ./.env; set +a     # loads YOUTUBE_CLIENT_ID / YOUTUBE_CLIENT_SECRET into this shell only
   ```
7. **Baseline the grant.** Both calls must succeed now; otherwise the "after" check proves nothing.
   ```bash
   curl -s "https://oauth2.googleapis.com/tokeninfo?access_token=$AT" | grep -E '"scope"|error'
   curl -s https://oauth2.googleapis.com/token -d grant_type=refresh_token \
     -d client_id="$YOUTUBE_CLIENT_ID" -d client_secret="$YOUTUBE_CLIENT_SECRET" \
     --data-urlencode refresh_token="$RT" | grep -oE '"(access_token|error)"[^,]*' | cut -c1-40
   ```
   Expect the YouTube scopes, then `"access_token"`. Also check that Postaryx appears at myaccount.google.com/permissions.
8. **Snapshot** with the verification SQL below. Before deletion it should show real data: the channel name, posts with a `releaseId`, and one `Errors` row.

## Verification SQL (run after each scenario)

```bash
qv <<'SQL'
-- A. Integration: must be a tombstone
SELECT name = 'Deleted channel'          AS name_ok,
       "internalId" LIKE 'deleted\_%'    AS internal_id_ok,
       token = ''                        AS token_blank,
       "refreshToken" IS NULL            AS refresh_null,
       "tokenExpiration" IS NULL         AS expiry_null,
       picture IS NULL AND profile IS NULL AND "customName" IS NULL
         AND "rootInternalId" IS NULL AND "customInstanceDetails" IS NULL AS metadata_null,
       "additionalSettings" = '[]'       AS settings_empty,
       disabled, "deletedAt" IS NOT NULL AS deleted,
       "refreshNeeded" = false AND "refreshNeededAt" IS NULL AND "metadataRefreshedAt" IS NULL AS flags_clear
FROM "Integration" WHERE id = :'iid';

-- B. The real channel id must be gone from every Integration row
SELECT count(*) AS rows_with_channel_id FROM "Integration" WHERE "internalId" = :'cid';

-- C. Posts: none live, no YouTube receipts left
SELECT count(*)                                                   AS total_posts,
       count(*) FILTER (WHERE "deletedAt" IS NULL)                AS live_posts,
       count(*) FILTER (WHERE "releaseId" IS NOT NULL
                          OR "releaseURL" IS NOT NULL
                          OR error IS NOT NULL)                   AS posts_with_youtube_data
FROM "Post" WHERE "integrationId" = :'iid';

-- D. Errors rows for this channel's posts
SELECT count(*) AS error_rows FROM "Errors" e
JOIN "Post" p ON p.id = e."postId" WHERE p."integrationId" = :'iid';

-- E. Plugs, plug data, webhook links, AI chat mentions
SELECT (SELECT count(*) FROM "Plugs"                WHERE "integrationId" = :'iid') AS plugs,
       (SELECT count(*) FROM "ExisingPlugData"      WHERE "integrationId" = :'iid') AS plug_data,
       (SELECT count(*) FROM "IntegrationsWebhooks" WHERE "integrationId" = :'iid') AS webhooks,
       (SELECT count(*) FROM mastra_messages WHERE content LIKE '%' || :'iid' || '%') AS chat_mentions;

-- F. Publish notices quoting the channel's video ("…published on Youtube at …watch?v=<VID>")
SELECT count(*) AS publish_notices FROM "Notifications"
WHERE "organizationId" = :'org' AND (content LIKE '%' || :'vid' || '%' OR link LIKE '%' || :'vid' || '%');
SQL
docker exec postaryx-redis redis-cli --scan --pattern "integration:$ORG:$IID:*" | wc -l   # analytics cache keys
```
(If Redis requires a password, add `-a "$REDIS_PASSWORD"`.)

**Pass means all of these:**
- **A:** every column is `t`.
- **B:** 0.
- **C:** `live_posts` = 0 and `posts_with_youtube_data` = 0. `total_posts` stays above 0, because the post rows remain soft-deleted with your own text. That's by design, as with the Meta scrub.
- **D:** 0.
- **E:** all 0.
- **F:** 0. Before the deletion it is 1 or more: the publish notice for the private video.
- **Redis:** 0.

The Integration row is deliberately kept as an anonymised tombstone (posts reference it). The check is that it holds no YouTube data.

## Scenario 1: disconnect in the app

1. Seed and snapshot as above.
2. In the app, open the channel's menu → Disconnect channel (on the launches page) and confirm.
3. This deletes immediately; no workflow is needed. `blogs | tail -2` should show `{"event":"youtube_data_deleted","integrationId":"<IID>","reason":"disconnect","revoked":true,"posts":N}`.
   - If you see `youtube_disconnect_deletion_deferred` instead, the inline delete failed. Run `purge_now`; the log should then show `purged: 1`.
4. Run the verification SQL. Everything must pass.
5. **Confirm the Google grant is really revoked** (step 7's calls again):
   ```bash
   curl -s "https://oauth2.googleapis.com/tokeninfo?access_token=$AT"
   # expect: "error": "invalid_token"
   curl -s https://oauth2.googleapis.com/token -d grant_type=refresh_token \
     -d client_id="$YOUTUBE_CLIENT_ID" -d client_secret="$YOUTUBE_CLIENT_SECRET" \
     --data-urlencode refresh_token="$RT"
   # expect: {"error": "invalid_grant", "error_description": "Token has been expired or revoked."}
   ```
   - **The refresh-token call is the decisive one.** An access token also turns `invalid_token` when its hour runs out, but a refresh token only stops working once it's revoked.
   - If it still returns an `access_token`, the revoke failed. Check `revoked:false` in the log line.
   - Also, at myaccount.google.com/permissions, Postaryx must be gone from the test account. Allow a minute or two.
6. `purge_now`, then `plogs | tail -1`: `purged` must be 0, which proves nothing was left pending.

## Scenario 2: revoke at Google, then run the purge

1. Reconnect the test channel. A disconnected channel stays a tombstone, so reconnecting creates a **new** row. Seed and snapshot again, and re-export `IID`/`ORG`/`CID` plus new `AT`/`RT`.
2. At myaccount.google.com/permissions (test account) → Postaryx → **Remove access**.
3. Run the step 5 curl calls from scenario 1 straight away. The refresh call must return `invalid_grant`. This confirms Google has revoked the grant before you run the purge.
4. Run the verification SQL **before** the purge. It should still show the data.
   - The regular token-refresh job may notice the refused grant first. That's fine: it flags the channel the same way (`refreshNeeded`, `refreshNeededAt`) and sends the same notice. Then step 5 reports `flagged:0`; go on with step 6.
5. `purge_now`. Wait for `ActivityTaskCompleted`, then check `plogs | tail -1`: `{"event":"youtube_daily_purge",...,"flagged":1,...,"purged":0,...}`.
   - **Nothing is deleted yet.** Google gives the same `invalid_grant` for a revoked and an expired grant, so the channel gets a 7-day reconnect window.
   - In the app: the channel shows as needing a reconnect, and the bell has "Your YouTube channel needs to be reconnected", saying the data is deleted and scheduled posts removed if it is not reconnected within 7 days.
   - SQL: `SELECT "refreshNeeded", "refreshNeededAt" FROM "Integration" WHERE id = '$IID';` → `t`, about now.
6. Simulate the 7 days passing (**staging/local only**; this rewrites a timestamp):
   ```bash
   q <<<"UPDATE \"Integration\" SET \"refreshNeededAt\" = now() - interval '8 days' WHERE id = '$IID';"
   ```
7. `purge_now`, then `plogs | tail -2`:
   - `{"event":"youtube_data_deleted","integrationId":"<IID>","reason":"reconnect_expired","revoked":true,...}`. Here `revoked:true` means Google answered 400, i.e. already revoked.
   - `{"event":"youtube_daily_purge",...,"expiredReconnects":1,"circuitOpen":false,...,"purged":1,...}`
   - `"circuitOpen":true` instead means more than max(3, 20% of connected) channels were due at once, usually leftover flagged or stale rows from earlier runs. Clear those, or set `YOUTUBE_PURGE_ALLOW_MASS_DELETION=true` on the orchestrator for one pass.
8. Run the verification SQL. Everything must pass.
9. The bell now also has "A YouTube channel was removed from Postaryx": not reconnected within 7 days, data deleted, scheduled posts removed, videos on YouTube not affected. It does not name the channel.

## Scenario 3: account deletion

1. Log in as the **throwaway** user, connect the test channel in their workspace, then seed and snapshot. Also record whether the workspace has AI chat history:
   ```bash
   qv <<'SQL'
   SELECT (SELECT count(*) FROM mastra_threads  WHERE "resourceId" = :'org') AS threads,
          (SELECT count(*) FROM mastra_messages WHERE thread_id IN
             (SELECT id FROM mastra_threads WHERE "resourceId" = :'org'))   AS messages;
   SQL
   ```
   For a meaningful check, send one message to the AI assistant first.
2. Go to Settings → Global Settings → Delete Account and confirm. Don't do this while impersonating; that's refused.
3. Deletion runs in the request, before the workspace is removed. `blogs` should show `"reason":"account_deletion"` for `<IID>`.
4. Run the verification SQL, plus these checks:
   ```bash
   qv <<'SQL'
   SELECT "deletedAt" IS NOT NULL AS org_deleted FROM "Organization" WHERE id = :'org';
   SELECT (SELECT count(*) FROM mastra_threads   WHERE "resourceId" = :'org') AS threads,
          (SELECT count(*) FROM mastra_resources WHERE id = :'org')          AS resources;
   SQL
   ```
   Expect `org_deleted = t`, then `threads = 0` and `resources = 0`.
5. Run scenario 1 step 5 (the grant checks). The grant must be revoked here too.
6. `purge_now`, then `plogs | tail -1`: `purged` must be 0. Deleting the account left nothing for the safety net.

## Cleanup
```bash
shred -u /tmp/yt-test-tokens.txt; unset AT RT YOUTUBE_CLIENT_SECRET
docker exec temporal-admin-tools temporal workflow describe --workflow-id youtube-data-purge-workflow   # must be Running
```
Delete the private test video(s) from the channel in YouTube Studio. Postaryx no longer holds their IDs, so it can't do this for you.
