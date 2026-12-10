# YouTube data deletion

YouTube API Services policy: all stored YouTube Authorized Data must be deleted as
soon as possible and within 7 calendar days when a user disconnects or revokes the
channel, submits a deletion request, or deletes their account. Stored API data must
not be kept for more than 30 days without being refreshed. The privacy policy
(postaryx.com/privacy, Section 8.7) promises this; the code below is what keeps the
promise. Change either side only together with the other.

## What counts as YouTube data, and where it lives

| Store | Values | How it is deleted |
|---|---|---|
| `Integration` | access/refresh token, expiry, channel ID (`internalId`, `rootInternalId`), title (`name`), image (`picture`), `profile`, `customInstanceDetails`, `additionalSettings` | Row becomes a tombstone: name `Deleted channel`, `internalId` `deleted_<random>`, everything else blank. Row kept because posts point at it (no cascades in the schema) |
| `Post` | video ID (`releaseId`), `releaseURL`, `error` (API error text) | Cleared; post retired (`deletedAt`). The customer's own text and settings stay |
| `Errors` | `body` = YouTube API request/response, `message` | Rows deleted |
| `Plugs`, `ExisingPlugData`, `IntegrationsWebhooks` | per-channel automation | Rows deleted |
| Redis `integration:{org}:{integrationId}:*` and `integration:{org}:{postId}:*` | channel and video analytics | Deleted (they also expire after 1 hour) |
| `Notifications` | publish notices quoting the video URL ("…published on Youtube at …watch?v=…") | The Workspace's notices containing one of the channel's video IDs or URLs deleted, in the same transaction. The daily job also deletes notices with a YouTube video link in Workspaces with no connected YouTube channel, and any older than 30 days |
| `mastra_messages` | assistant tool output quoting the channel | Messages mentioning the integration ID deleted; on account deletion the organization's whole assistant history is deleted |
| Google | the OAuth grant | Revoked at `oauth2.googleapis.com/revoke` with the refresh token |

Analytics are never written to Postgres. Channel title, image and handle are
refreshed from YouTube by the daily job (`metadataRefreshedAt`); a channel whose
metadata could not be refreshed for 30 days is deleted.

## Code

`YouTubeDataDeletionService.deleteYouTubeData(integrationId, reason)` in
`libraries/nestjs-libraries/src/database/prisma/deletion/` does all of the above.
It is idempotent, and throws if a store could not be cleared.

**Revoke first, and what happens when Google can't be reached.** The grant is
revoked before anything is erased, because the refresh token is needed to revoke
it. That is why the in-app disconnect only *retires* the row (`deletedAt`) before
calling it, and does not use `IntegrationRepository.deleteChannel`, which erases
the tokens. A 400 `invalid_token` / `invalid_grant` from Google means the grant is
already gone and counts as revoked. Any other failure (network, 5xx, another 400)
leaves the row retired with its data and tokens, logs `youtube_revoke_retry_pending`,
and the daily job retries. Once the row has been retired for 5 days
(`YOUTUBE_REVOKE_RETRY_DAYS`), the data and tokens are deleted without the revoke
and `youtube_revoke_gave_up` is logged, so deletion still finishes within 7 days.

| Trigger | Caller | When |
|---|---|---|
| Disconnect in the app (also public API, enterprise API) | `IntegrationService.deleteChannel` | Immediately |
| Account deletion (Settings → Delete account) | `UsersService.deleteAccount`, before `deleteIntegrationsForAccount` | Immediately |
| Emailed deletion request | `POST /admin/youtube-data-deletion` (super admin; dry run unless `confirm: true`) | When an operator runs it |
| Revoked in Google Account permissions | `RefreshIntegrationService` on `invalid_grant`, and the daily job's grant check | On the next refresh, or within a day |
| Anything that failed above | `youtubeDataPurgeWorkflow` (daily) | Within a day |

When a YouTube channel is flagged for reconnect, the Workspace's members get an
in-app notice and an email saying it must be reconnected within 7 days or its
YouTube data is deleted (`YOUTUBE_RECONNECT_WARNING`; sent once, when the flag is set).

The daily job (`runDailyPurge`) also deletes channels that have needed a reconnect
for more than 7 days (`refreshNeededAt`, e.g. Workspace `invalid_rapt`), and
`Errors` rows for YouTube older than 30 days, clears YouTube API error text on
posts last updated more than 30 days ago, and deletes notifications quoting a
YouTube video link (`youtube.com/watch`, `youtu.be/`, `youtube.com/shorts`) in
Workspaces with no connected YouTube channel, or older than 30 days anywhere
(`notificationsDeleted` in its log). Publish emails already sent are outside
Postaryx's control.

## Operations

- Backups are kept 5 days and deleted at the next daily cleanup (`docs/ORACLE-VM-DEPLOYMENT.md` §12), so a backup copy of
  deleted data is gone within 7 days. Delete manual pre-deploy dumps after a
  deploy (`docs/deployment-and-run-process.md` D6).
- Temporal keeps closed workflow history for 72 hours (`DEFAULT_NAMESPACE_RETENTION`).
- Check the daily job is running:
  `docker exec temporal-admin-tools temporal workflow describe --workflow-id youtube-data-purge-workflow`
- Its result is logged as `youtube_daily_purge` (`revokePending` counts channels
  still waiting for Google); failures as `youtube_data_deletion_failed`.
- `youtube_revoke_gave_up` means a grant may still be live at Google although
  Postaryx holds no data or token for it any more. Look into why Google was
  unreachable for 5 days.
