# YouTube data deletion

YouTube API Services policy: all stored YouTube Authorized Data must be deleted as
soon as possible and within 7 calendar days when a user disconnects the channel
in Postaryx, submits a deletion request, or deletes their account (III.D.2.3.i),
and within 30 calendar days when access is revoked from the user's Google Account
(III.D.2.3.ii). An app must also periodically check its tokens and delete the data
of users whose tokens cannot be refreshed. Stored API data must not be kept for
more than 30 days without being refreshed (III.E.4.c). The privacy policy
(postaryx.com/privacy, Section 8.7) promises this; the code below is what keeps the
promise. Change either side only together with the other.

## What counts as YouTube data, and where it lives

| Store | Values | How it is deleted |
|---|---|---|
| `Integration` | access/refresh token, expiry, channel ID (`internalId`, `rootInternalId`), title (`name`), image (`picture`), `profile`, `customInstanceDetails`, `additionalSettings` | Row becomes a tombstone: name `Deleted channel`, `internalId` `deleted_<random>`, everything else blank. Row kept because posts point at it (no cascades in the schema) |
| `Post` | video ID (`releaseId`), `releaseURL`, `error` (API error text) | Cleared; post retired (`deletedAt`). The customer's own text and settings stay. While the channel is connected, each video ID is confirmed with YouTube daily (`releaseRefreshedAt`); IDs of deleted videos are cleared, and IDs not confirmed for 24 days are cleared |
| `Errors` | `body` = YouTube API request/response, `message` | Rows deleted |
| `Plugs`, `ExisingPlugData`, `IntegrationsWebhooks` | per-channel automation | Rows deleted |
| Redis `integration:{org}:{integrationId}:*` and `integration:{org}:{postId}:*` | channel and video analytics | Deleted (they also expire after 1 hour) |
| `Notifications` | publish notices quoting the video URL ("…published on Youtube at …watch?v=…") | The Workspace's notices containing one of the channel's video IDs or URLs deleted, in the same transaction. The daily job also deletes notices with a YouTube video link in Workspaces with no connected YouTube channel, and any older than 24 days |
| `mastra_messages` | assistant tool output quoting the channel | Messages mentioning the integration ID deleted; on account deletion the organization's whole assistant history is deleted |
| Google | the OAuth grant | Revoked at `oauth2.googleapis.com/revoke` with the refresh token |

**Channel images are not stored.** A YouTube row's `picture` is Google's URL
(`yt3.ggpht.com` / `lh3.googleusercontent.com`), refreshed daily; the frontend shows
it with a plain `<img>` and falls back to `/no-picture.jpg`. Older versions copied the
image into our storage on every connect and token refresh. Such a copy is removed when
the daily check replaces it with Google's URL and when the channel is deleted
(`removeStoredPicture`; only URLs under `FRONTEND_URL/uploads/` or
`CLOUDFLARE_BUCKET_URL` are ever passed to storage, and never one another row still
uses). Copies orphaned before this change are found with
`scripts/list-orphan-uploads.sh --volume postaryx-prod_postaryx-uploads`, a read-only
dry run that lists files no database row mentions; review the list and delete by hand.

Analytics are never written to Postgres. Channel title, image and handle are
refreshed from YouTube by the daily job (`metadataRefreshedAt`); a channel whose
metadata could not be refreshed for 24 days is deleted (see the timing table for why
24, not 30).

## Code

`YouTubeDataDeletionService.deleteYouTubeData(integrationId, reason)` in
`libraries/nestjs-libraries/src/database/prisma/deletion/` does all of the above.
It is idempotent, and throws if a store could not be cleared.

**One Google grant, many channels.** Google keeps one grant per Google account
and OAuth client, and revoking any token ends all of it. YouTube, Google Business
Profile (`gmb`) and Google sign-in share one client (`YOUTUBE_CLIENT_ID`), and for
YouTube and GMB rows `rootInternalId` is the Google account id. So before revoking,
`sharesGrantWithLiveChannel` checks for another live YouTube or GMB row, in any
Workspace, with the same `rootInternalId`, refresh token or access token. If there
is one, Google is not called (`youtube_revoke_skipped_shared_grant`), only this
channel's data is deleted, and the grant is revoked with the last channel. Picker
rows (`inBetweenSteps`) do not count. When a channel already connected in the
Workspace is picked again, `IntegrationRepository.updateIntegration` moves the
fresh tokens to the live row and blanks them on the abandoned picker row.

**Revoke first, and what happens when Google can't be reached.** The grant is
revoked before anything is erased, because the refresh token is needed to revoke
it. That is why the in-app disconnect only *retires* the row (`deletedAt`) before
calling it, and does not use `IntegrationRepository.deleteChannel`, which erases
the tokens. A 400 `invalid_token` / `invalid_grant` from Google means the grant is
already gone and counts as revoked. On any other failure (network, 5xx, another
400) the data is **still erased from the database at once**; only the token needed
to retry is kept, in Redis (`YouTubeRevokeQueue`, key `youtube:revoke-retry:<id>`,
TTL 5 days = `YOUTUBE_REVOKE_RETRY_DAYS`), and `youtube_revoke_queued` is logged.
The daily job retries each queued revoke. It drops the entry when Google accepts
it, when another live channel now holds the same grant, or on its last try
(`youtube_revoke_gave_up`). Redis is not in the backups (`backup.sh` dumps Postgres
and uploads only), so no backup holds a deleted channel's token. Production Redis
evicts least-recently-used keys at its 256 MB cap, so an entry can disappear early;
that only ends the retries sooner. If queueing itself fails (Redis down), the
deletion fails before anything is erased and is retried whole.

| Trigger | Caller | When |
|---|---|---|
| Disconnect in the app (also public API, enterprise API) | `IntegrationService.deleteChannel` | Immediately |
| Account deletion (Settings → Delete account) | `UsersService.deleteAccount`, before `deleteIntegrationsForAccount` | Immediately |
| Emailed deletion request | `POST /admin/youtube-data-deletion` (super admin; dry run unless `confirm: true`; see the runbook below) | Target: within 1 business day of the email |
| Revoked in Google Account permissions, or the grant expired | `RefreshIntegrationService` and the daily job's grant check flag it for reconnect on `invalid_grant`; the daily job deletes it after the 7-day window | Flagged on the next refresh or within a day, deleted about 7–8 days later |
| Anything that failed above | `youtubeDataPurgeWorkflow` (daily) | Within a day |

**A refused grant is flagged, not deleted.** Google answers `invalid_grant` both
for a grant the user revoked and for one that expired (OAuth app in Testing mode,
the per-account token limit, a Workspace session policy, `invalid_rapt`), and the
two cannot be told apart. So the channel is flagged for reconnect
(`refreshNeeded`, `refreshNeededAt`) and the Workspace's members get an in-app
notice and an email saying it must be reconnected within 7 days or its YouTube
data is deleted and its scheduled posts removed (`YOUTUBE_RECONNECT_WARNING`;
sent once, when the flag is set). The daily job deletes it after 7 days, well
within the 30 days allowed for a revocation in the Google Account. If the daily
grant check finds that a flagged channel's grant and metadata work again (a
passing failure), it lifts the flag (`youtube_reconnect_flag_cleared`).

**A failed refresh never puts a picked channel back in the picker.** A YouTube
token refresh also re-reads the channel (`reConnect`, `channels.list`); when that
fails (quota, network), `RefreshIntegrationService.setBetweenSteps` flags the
channel for reconnect like a refused grant. It used to set `inBetweenSteps`, and
the daily job then took the live channel for an abandoned picker and deleted it a
day later. A picker row counts as abandoned only if no channel was ever picked on
it (`internalId = rootInternalId`, `isNeverPickedYouTubeRow`); a legacy row with no
`rootInternalId` counts as picked.

The daily job (`runDailyPurge`) also:

- moves picked channels a failed refresh left in the picker state (before the fix
  above) to the reconnect flow, with the notice (`stuckMovedToReconnect`);
- starts the 7-day window, with the notice, for channels flagged before
  `refreshNeededAt` existed (`windowsStarted`); a channel is never deleted before
  its window has started;
- deletes channel pickers abandoned for a day (a Google login whose channel was
  never picked);
- warns the Workspace once when a channel's metadata has not been refreshed for
  17 days (`metadataWarnedAt`, cleared by the next refresh), and deletes it at 24.
  A connect or reconnect counts as a refresh: the picker save has just fetched the
  channel's name and picture, so it sets `metadataRefreshedAt` and clears
  `metadataWarnedAt`. A token refresh does not (it re-saves the stored details).
  Failed metadata fetches are logged (`youtube_metadata_fetch_failed`) and counted
  (`metadataFetchFailed`);
- tells the Workspace, without naming the channel (a notice is kept, and the name
  is YouTube data), whenever it deletes a channel nobody asked to delete: reconnect
  expired, or metadata stale. Deletions someone asked for send no notice;
- confirms every stored video ID with YouTube (`videos.list`, 50 IDs per call, 1
  quota unit each, `youtube.readonly` scope): IDs that still exist get
  `releaseRefreshedAt`, IDs of deleted videos are cleared with the notices quoting
  them (`videosRefreshed`, `videosCleared`). A failed call is logged
  (`youtube_video_refresh_failed`) and clears nothing; neither does an answer of
  "none of 4 or more videos exist", which points at a fault rather than a mass
  deletion. IDs not confirmed for 24 days, e.g. on a channel whose grant stopped
  working, are cleared (`videosExpired`). Old posts then lose their "view on
  YouTube" link and per-video analytics;
- deletes `Errors` rows for YouTube older than 24 days, clears YouTube API error text on
posts last updated more than 24 days ago, and deletes every notification about
YouTube (mentioning `youtube` or `youtu.be`: they can quote a channel's name, a video
link or YouTube's error text) older than 24 days, and those quoting a video link in
Workspaces with no connected YouTube channel (`notificationsDeleted` in its log).
Emails already sent are outside Postaryx's control.

**Notices go with the channel.** Deleting a channel also deletes the Workspace's
notices that quote its videos, and every notice there that mentions YouTube and does
not name a YouTube channel still live in the Workspace (names are matched in the
notice text, any letter case). YouTube's error text and "could not refresh your youtube
channel" notices name no channel, so they cannot be tied to one and go with every
deletion. The cost: the in-app copy of another channel's reconnect notice may go too;
its email was already sent, and that channel stays flagged. Notices naming a remaining
channel stay until the 24-day rule removes them.

**Scheduled posts in Temporal.** A scheduled post's workflow sleeps until the publish
date, and Temporal keeps its history while it is open. `getPost` therefore returns
only the post's `id`, `state` and `publishDate`, never the channel row (tokens, name,
picture); the channel is read after the sleep. Every YouTube deletion terminates the
deleted posts' running workflows (`YouTubePostWorkflows`, by the Workspace's
`organizationId` search attribute; `workflowsStopped` / `workflowsNotStopped` in
`youtube_data_deleted`), as the in-app Delete always did; the closed history then goes
with the 72-hour retention. Workflows started before this release still hold the
whole post: the pre-check's R8 counts scheduled YouTube posts; if it is above 0 at
deploy, re-save those posts after the deploy (any edit restarts the workflow).

## Operations

- Backups are kept 5 days (`find -mtime +4` in `backup.sh`, `docs/ORACLE-VM-DEPLOYMENT.md`
  §12). With a daily 03:00 run, a dump is removed by the run 5 or 6 days after it was
  taken, so a backup copy of deleted data outlives the deletion by up to ~6 days.
  Delete manual pre-deploy dumps after a deploy (`docs/deployment-and-run-process.md` D6).
- Worst cases, live database → last backup copy gone:

  | Trigger | Erased from the database | Gone from backups |
  |---|---|---|
  | Delete in the app, account deletion | at once (a failed inline run: next daily pass, ≤ ~1 day) | ≤ ~6 days (≤ ~7 after a failed inline run) |
  | Emailed deletion request | when an operator runs it: target 1 business day | that + ~6 days |
  | Revoked or expired at Google | flagged ≤ ~1 day after; deleted after the 7-day window, ≤ ~9 days; with the circuit breaker open, ≤ 22 days | ≤ ~15 days, ≤ ~28 with the breaker open (policy allows 30) |
  | Any YouTube data not refreshed: channel details, video IDs, stored API responses (`Errors`), notices quoting videos | day 24 (+ ≤ 1 day) | ≤ ~31 days after the last refresh: a backup taken on day 24 holds day-0 data until ~day 30 |

  Every kind of stored YouTube data that is not refreshed is deleted at day 24, not 30
  (`YOUTUBE_DATA_MAX_AGE_DAYS` = the policy's 30 less `BACKUP_RETENTION_DAYS` = 6; channel
  details are warned about at day 17), so the backup copies made before the deletion are
  also gone by about day 30. The policy text still reads
  "refreshed or deleted within 30 days".
- Temporal keeps closed workflow history for 72 hours. `DEFAULT_NAMESPACE_RETENTION=72h` in
  `docker-compose.yaml` only applies when the `default` namespace is first created; on an
  existing install set it once with
  `temporal operator namespace update --retention 72h default` and check with
  `temporal operator namespace describe default`.
- Check the daily job is running:
  `docker exec temporal-admin-tools temporal workflow describe --workflow-id youtube-data-purge-workflow`
- Its result is logged as `youtube_daily_purge` (`revokePending` counts queued
  revokes still waiting for Google, `revokesRetried` those Google accepted on a retry,
  `revokesAbandoned` those given up); failures as `youtube_data_deletion_failed`.
- `youtube_purge_circuit_open` means the reconnect windows expiring in this pass
  span more Workspaces than max(3, 20% of the Workspaces with a connected YouTube
  channel), so those deletions are held. That points at a fault on our side, not
  at users: the OAuth app in Testing mode (refresh tokens die after 7 days), a
  wrong `YOUTUBE_CLIENT_SECRET`, or a YouTube quota outage. Fix the cause; the
  channels then refresh and lift their own flags. If the deletions are genuine,
  set `YOUTUBE_PURGE_ALLOW_MASS_DELETION=true` on the orchestrator for one pass and
  remove it afterwards. **The breaker can only delay**: a channel flagged 21 days
  ago (`YOUTUBE_RECONNECT_DEADLINE_DAYS`) is deleted anyway (`deletedPastDeadline`
  in the event), so with 6 days of backups the 30 days hold. It never holds
  deletions someone asked for, nor stale channel details (24 + 6 = 30 leaves no
  room).
- `youtube_purge_mass_metadata_warning` is the early alarm for the same faults:
  the day-17 warnings of one pass span too many Workspaces. Those channels are
  deleted in 7 days unless their details refresh; fix the cause now.
  `youtube_purge_mass_stale_deletion` means that deletion is happening.
- `youtube_revoke_gave_up` means a grant may still be live at Google although
  Postaryx holds no data or token for it any more. Look into why Google was
  unreachable for 5 days.

## Environments other than production (`YOUTUBE_GOOGLE_CALLS`)

Google's revoke endpoint needs only the token, not the OAuth client. So any
environment that holds production tokens, such as staging or a laptop restored
from a production dump, would end real users' Google grants when its YouTube data
job runs (it runs at every orchestrator start), whatever `YOUTUBE_CLIENT_ID` it
is configured with, and its notice emails would reach real users.

There is no staging environment today, so this setting is only needed if a
staging or test copy of production data is ever created. In that case, set
**`YOUTUBE_GOOGLE_CALLS=false`** there (the orchestrator and the backend). Then
the YouTube data job:

- makes no Google call: no revoke (`youtube_revoke_skipped_google_calls_disabled`),
  no retry of queued revokes, no grant or video check;
- runs no automatic deletion and no day-17 warning (they depend on the grant
  check); deletions someone asked for and the database clean-ups still run;
- sends its notices in the app only, never by email;
- logs `youtube_google_calls_disabled` on each pass, so the setting shows in the
  logs at every start.

Unset or any other value means on. Production must leave it unset.

This does not stop the rest of Postaryx from using production tokens (posting,
token refresh, analytics, every provider). The real protection is never to load
production tokens anywhere else: scrub them first (below).

**Check a non-production database for production tokens (read-only).** Run on
the staging host, then the same query on production, and compare. Only hashes
of channel IDs leave the database, never tokens:

```bash
# PG_CONTAINER: the Postgres container on that host (docker ps)
docker exec -i "$PG_CONTAINER" sh -c 'psql -X -A -t -U "$POSTGRES_USER" -d "$POSTGRES_DB"' <<'SQL' | sort > /tmp/channels-$(hostname).txt
BEGIN READ ONLY;
SELECT "providerIdentifier" || '|' || md5("internalId")
  FROM "Integration"
 WHERE "deletedAt" IS NULL AND (coalesce(token, '') <> '' OR "refreshToken" IS NOT NULL);
ROLLBACK;
SQL
wc -l /tmp/channels-$(hostname).txt
```

Copy both files to one machine and count the channels holding a token in both:
`comm -12 channels-staging.txt channels-prod.txt | cut -d'|' -f1 | sort | uniq -c`.
Anything beyond your own test channels (connected on both on purpose) means the
staging database came from production. Delete the two files afterwards.

**Scrub production tokens and emails from a copy (staging, local).** Take a
dump of that database first. This empties every channel token of every
provider, disables the channels, and rewrites every email except your test
accounts, so nothing can reach real accounts or people:

```sql
BEGIN;
UPDATE "Integration" SET token = '', "refreshToken" = NULL, disabled = true;
UPDATE "User" SET email = 'scrubbed-' || id || '@example.invalid'
 WHERE email NOT IN ('you@your-domain.example');   -- keep your test logins
COMMIT;
```

Then reconnect the test channels you need. Run it before the copy's backend or
orchestrator starts for the first time.

## Design decisions

- **Trial abuse (accepted gap).** `checkPreviousConnections` stops a trial Workspace
  from connecting an account some other Workspace already had, by `rootInternalId`
  (for YouTube, the Google account ID), raw or as the md5 hash that account deletion
  keeps for other providers. A deleted YouTube channel's tombstone keeps neither, so
  the same Google account can start a new trial elsewhere. Keeping the ID, or a hash
  of it, to block that would be data derived from the Google/YouTube grant kept past
  the deletion, which the policy does not allow. Trial abuse through YouTube is accepted;
  other signals (payment method, email) are where it should be caught.
- **The revoke-retry queue stays in Redis.** A revoke Google could not accept must be
  retried, and that needs the token. Keeping it in Postgres would put it into every
  daily backup for 5 more days; Redis is not backed up, holds it with a 5-day TTL,
  and loses nothing that matters if it evicts the key early (only the retries end
  sooner, logged as `youtube_revoke_gave_up` once they run out).

## Runbook: emailed deletion request

Target: **done within 1 business day** of the email reaching support@postaryx.com.
The privacy policy promises deletion within 7 days; this target keeps the margin.

1. Check the request came from the account's own address (or ask the sender to write
   from it). Note the date it arrived.
2. Dry run, as a super admin (`auth` cookie from a logged-in super-admin session):
   ```bash
   curl -s -X POST "$BACKEND_URL/admin/youtube-data-deletion" \
     -H 'Content-Type: application/json' -H "auth: $AUTH" \
     -d '{"email":"person@example.com"}'
   ```
   `targets` lists the YouTube channels that would be deleted, each with the
   `requesterRoles` the email holds in that Workspace. Only Workspaces where the email
   is owner (`SUPERADMIN`) or `ADMIN` are listed. If the person is only a member, reply
   that the Workspace owner has to ask, or delete the channel in the app.
3. Run it again with `"confirm": true`. `deleted` counts channels done; `pending` lists
   channels deleted whose Google revoke is queued; `failed` lists channels retired and
   left for the daily job (look at `youtube_data_deletion_failed` in the logs).
4. Reply to the sender with the date of deletion. Record the request (date in, date
   done, channel count) wherever deletion requests are tracked.

## Follow-up (not implemented)

- **Use a separate OAuth client ID for YouTube**, so revoking YouTube never affects
  Google Business Profile or Google sign-in. Today all three share `YOUTUBE_CLIENT_ID`,
  so a YouTube grant is not revoked while a GMB channel on the same Google account is
  still connected (the YouTube data is still deleted on time; only the shared
  authorization stays until that channel goes, and the user can revoke it any time at
  https://security.google.com/settings/security/permissions). Existing YouTube channels
  would have to reconnect under the new client.
