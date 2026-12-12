import { Injectable, Logger, Optional } from '@nestjs/common';
import { IntegrationManager } from '@gitroom/nestjs-libraries/integrations/integration.manager';
import { AnalyticsCacheService } from '@gitroom/nestjs-libraries/redis/analytics.cache.service';
import { NotificationService } from '@gitroom/nestjs-libraries/database/prisma/notifications/notification.service';
import { YouTubeDataRepository } from '@gitroom/nestjs-libraries/database/prisma/deletion/youtube.data.repository';
import { YouTubeRevokeQueue } from '@gitroom/nestjs-libraries/database/prisma/deletion/youtube.revoke.queue';
import { YouTubePostWorkflows } from '@gitroom/nestjs-libraries/database/prisma/deletion/youtube.post.workflows';
import { UploadFactory } from '@gitroom/nestjs-libraries/upload/upload.factory';
import {
  YOUTUBE_PROVIDER,
  YOUTUBE_RECONNECT_WARNING,
  isOwnUpload,
  isYouTubeTombstone,
  youTubeGoogleCallsEnabled,
} from '@gitroom/nestjs-libraries/database/prisma/deletion/youtube.tombstone';

const DAY = 24 * 60 * 60 * 1000;

/** A channel waiting for a reconnect longer than this is deleted. */
export const YOUTUBE_RECONNECT_WINDOW_DAYS = 7;

/** YouTube API Services policy: refreshed or deleted within this many days. */
export const YOUTUBE_POLICY_MAX_AGE_DAYS = 30;

/** How long a backup can still hold a copy after a deletion (backup.sh). */
export const BACKUP_RETENTION_DAYS = 6;

/**
 * Every kind of stored YouTube data that is not refreshed (channel details,
 * video IDs, stored API responses, notices quoting videos) is deleted after
 * this many days, so the backup copies made before the deletion are also
 * gone within the policy's 30 days.
 */
export const YOUTUBE_DATA_MAX_AGE_DAYS =
  YOUTUBE_POLICY_MAX_AGE_DAYS - BACKUP_RETENTION_DAYS;

/** Channel metadata this old triggers a warning; deleted at 24 days. */
export const YOUTUBE_METADATA_WARNING_DAYS = 17;

/** A channel picker left this long without a channel picked is purged. */
export const YOUTUBE_ABANDONED_PICKER_DAYS = 1;

/**
 * Circuit breaker, counted in Workspaces: when the reconnect windows that
 * expire in one pass span more than this share of the Workspaces with a
 * connected YouTube channel (never fewer than YOUTUBE_PURGE_BREAKER_MIN),
 * that points at a fault on our side (the OAuth app in Testing mode, a
 * wrong client secret, a quota outage), not at users. Those deletions are
 * then held and an operator is alerted. Set
 * YOUTUBE_PURGE_ALLOW_MASS_DELETION=true for one run once it is checked.
 *
 * The breaker can only delay, never prevent, a deletion the policy requires:
 * - a channel whose reconnect window expired is deleted at the latest
 *   YOUTUBE_RECONNECT_DEADLINE_DAYS after it was flagged, breaker or not;
 * - stale channel details (24 days) are deleted on time, always: 24 days
 *   plus 6 days of backups is the policy's 30. The alarm for a fault on our
 *   side comes earlier instead, when the day-17 warnings span too many
 *   Workspaces at once (youtube_purge_mass_metadata_warning).
 */
export const YOUTUBE_PURGE_BREAKER_SHARE = 0.2;
export const YOUTUBE_PURGE_BREAKER_MIN = 3;

/**
 * Days after a channel is flagged by which it is deleted even with the
 * circuit breaker open: the 7-day window, then up to 14 days to fix a fault
 * on our side. Plus 6 days of backups, within 30.
 */
export const YOUTUBE_RECONNECT_DEADLINE_DAYS = 21;

/**
 * How long a revoke Google could not accept is retried. The channel's data
 * is erased from the database at once either way; only the token needed for
 * the retry waits, in Redis (YouTubeRevokeQueue), which is not backed up.
 */
export const YOUTUBE_REVOKE_RETRY_DAYS = 5;

/** A retry with less than this left is the last one. */
const LAST_RETRY_SECONDS = 26 * 60 * 60;

/** Google's answers to a revoke that mean the grant is already gone. */
const ALREADY_REVOKED_CODES = ['invalid_token', 'invalid_grant'];

export type YouTubeDeletionResult = {
  deleted: boolean;
  revoked: boolean;
  /** Another live channel holds the same Google grant; not revoked. */
  revokeSkipped?: boolean;
  /**
   * Google could not be reached. The data is deleted anyway; the token is
   * queued in Redis and the revoke retried daily.
   */
  revokePending?: boolean;
};

export type YouTubeDeletionReason =
  | 'disconnect'
  | 'account_deletion'
  | 'deletion_request'
  | 'reconnect_expired'
  | 'stale_metadata'
  | 'safety_net';

type YouTubeProviderLike = {
  revokeToken?: (token: string) => Promise<unknown>;
  refreshToken?: (refreshToken: string) => Promise<{
    accessToken: string;
    refreshToken?: string;
    expiresIn: number;
  }>;
  fetchPageInformation?: (
    accessToken: string,
    data: { id: string }
  ) => Promise<{ name: string; picture: string; username?: string }>;
  existingVideoIds?: (accessToken: string, ids: string[]) => Promise<string[]>;
};

/**
 * When YouTube returns none of this many stored IDs or more, the answer is
 * taken as a fault (wrong account, API trouble), not as every video deleted.
 */
const ALL_MISSING_SUSPICIOUS = 4;

/**
 * True when Google refused to refresh the grant (`invalid_grant`, including
 * its `invalid_rapt` subtype). Google gives the same answer for a grant the
 * user revoked and one that expired (an app in Testing mode, the per-account
 * token limit, a Workspace session policy), so the two cannot be told apart.
 * Either way the channel is flagged for reconnect and the Workspace told; it
 * is deleted if not reconnected within YOUTUBE_RECONNECT_WINDOW_DAYS.
 */
export const isGrantRejected = (err: any): boolean => {
  const data = err?.response?.data || {};
  const text = [
    data.error,
    data.error_subtype,
    data.error_description,
    err?.message,
  ]
    .filter(Boolean)
    .join(' ');

  return text.includes('invalid_grant') || text.includes('invalid_rapt');
};

/**
 * The token to revoke with: the refresh token when there is one (it does not
 * expire; Google refuses to revoke with an expired access token). Rows from
 * accounts deleted before this service existed hold an MD5 of each token
 * instead; a hash cannot revoke anything and is not sent to Google.
 */
const usableToken = (integration: {
  token: string;
  refreshToken: string | null;
}) => {
  const usable = (value: string | null) =>
    value && !/^[0-9a-f]{32}$/.test(value) ? value : undefined;
  return usable(integration.refreshToken) || usable(integration.token);
};

/** Notices for deletions nobody in the Workspace asked for. */
const AUTOMATIC_DELETION_NOTICES: Partial<
  Record<YouTubeDeletionReason, { subject: string; cause: string }>
> = {
  reconnect_expired: {
    subject: 'A YouTube channel was removed from Postaryx',
    cause: 'One of your YouTube channels was not reconnected within 7 days',
  },
  stale_metadata: {
    subject: 'A YouTube channel was removed from Postaryx',
    cause:
      `Postaryx could not refresh the details of one of your YouTube channels from YouTube for ${YOUTUBE_DATA_MAX_AGE_DAYS} days`,
  },
};

/**
 * Deletes the YouTube Authorized Data Postaryx stores, as YouTube API Services
 * policy requires: within 7 days of a disconnect in Postaryx, a deletion
 * request or an account deletion; and, for a grant revoked or expired on the
 * Google side, after a 7-day reconnect window (well within the 30 days the
 * policy allows for a revocation made in the user's Google Account).
 *
 * "All data" is: OAuth tokens (revoked at Google, then erased), the channel
 * ID, title, image and other channel metadata, video IDs and URLs, upload
 * status and error text, stored API responses (`Errors.body`), cached
 * analytics, notifications quoting the videos, and assistant chat messages
 * that quote the channel.
 */
@Injectable()
export class YouTubeDataDeletionService {
  private readonly _logger = new Logger(YouTubeDataDeletionService.name);
  private _storage: { removeFile(path: string): Promise<void> } =
    UploadFactory.createStorage();

  constructor(
    private _repository: YouTubeDataRepository,
    private _integrationManager: IntegrationManager,
    private _analyticsCacheService: AnalyticsCacheService,
    private _postWorkflows: YouTubePostWorkflows,
    @Optional() private _notificationService?: NotificationService,
    @Optional()
    private _revokeQueue: YouTubeRevokeQueue = new YouTubeRevokeQueue()
  ) {}

  private provider(): YouTubeProviderLike | undefined {
    return this._integrationManager.getSocialIntegration(
      YOUTUBE_PROVIDER
    ) as unknown as YouTubeProviderLike | undefined;
  }

  /**
   * Marks a channel as deleted (sets `deletedAt`) and nothing else: the
   * tokens stay, so the revoke that follows can use them, and the daily
   * purge finishes the deletion if the rest of it fails.
   */
  async retire(integrationId: string) {
    await this._repository.retire(integrationId);
  }

  /**
   * Deletes all YouTube data held against one integration.
   *
   * Safe to call more than once and on any row: a non-YouTube row or one
   * that is already a tombstone is left alone. Throws when a store could not
   * be cleared, so callers (or the daily job) can retry.
   *
   * The grant is revoked at Google first, unless another live channel holds
   * the same grant (see sharesGrantWithLiveChannel). If Google cannot be
   * reached, the token is queued in Redis for YOUTUBE_REVOKE_RETRY_DAYS and
   * the data is deleted all the same: nothing waits in the database.
   *
   * For a deletion nobody asked for (reconnect expired, metadata stale) the
   * Workspace is told what was deleted.
   */
  async deleteYouTubeData(
    integrationId: string,
    reason: YouTubeDeletionReason
  ): Promise<YouTubeDeletionResult> {
    const integration = await this._repository.findIntegration(integrationId);

    if (
      !integration ||
      integration.providerIdentifier !== YOUTUBE_PROVIDER ||
      isYouTubeTombstone(integration)
    ) {
      return { deleted: false, revoked: false };
    }

    // Before the scrub, while a token still exists to revoke with.
    const outcome = await this.revoke(integration, reason);
    const revoked = outcome === 'revoked';

    if (outcome === 'failed') {
      // Queued before the scrub: if Redis is down this throws while the row
      // still holds the token, and the whole deletion is retried.
      await this._revokeQueue.add(
        integration.id,
        {
          token: usableToken(integration)!,
          rootInternalId: integration.rootInternalId,
        },
        YOUTUBE_REVOKE_RETRY_DAYS * DAY / 1000
      );
      this._logger.warn(
        JSON.stringify({
          event: 'youtube_revoke_queued',
          integrationId: integration.id,
          reason,
        })
      );
    }

    // Read before the scrub so the per-post cache keys can be built, and the
    // notifications quoting the videos can be found.
    const postIds = await this._repository.getPostIds(integration.id);
    const videoRefs = await this._repository.getVideoRefs(integration.id);

    // Before the scrub too: once the row is a tombstone nothing retries, so
    // every step that can fail runs while the row still marks work as owed.
    await this.ignoreMissingTable(() =>
      this._repository.deleteChatMessagesMentioning(
        integration.organizationId,
        integration.id
      )
    );

    await this._repository.purgeIntegration(integration.id, postIds, {
      organizationId: integration.organizationId,
      videoRefs,
      channelName: integration.name,
    });

    // A sleeping post workflow keeps a copy of the post in its Temporal
    // history until it wakes. Stopping it closes the history, which the
    // namespace retention (72 hours) deletes. Best effort, logged.
    const workflows = await this._postWorkflows.stop(
      integration.organizationId,
      postIds
    );

    // The channel image, if an older version of Postaryx copied it into our
    // storage. New connections keep Google's URL and store no file.
    await this.removeStoredPicture(integration.id, integration.picture);

    // Cached analytics expire within an hour anyway; clearing them makes the
    // deletion immediate. The row is already a tombstone here, so nothing
    // would retry an unfinished sweep: it is logged, and the TTL finishes it.
    const cache = await this._analyticsCacheService.clearIntegrationAnalytics(
      integration.organizationId,
      integration.id,
      postIds
    );

    if (cache.truncated) {
      this._logger.warn(
        JSON.stringify({
          event: 'youtube_cache_cleanup_incomplete',
          integrationId: integration.id,
          scanned: cache.scanned,
          deleted: cache.deleted,
        })
      );
    }

    this._logger.log(
      JSON.stringify({
        event: 'youtube_data_deleted',
        integrationId: integration.id,
        reason,
        revoked,
        revokeSkipped: outcome === 'shared',
        posts: postIds.length,
        workflowsStopped: workflows.stopped,
        workflowsNotStopped: workflows.failed,
      })
    );

    await this.notifyAutomaticDeletion(integration, reason);

    return {
      deleted: true,
      revoked,
      ...(outcome === 'shared' ? { revokeSkipped: true } : {}),
      ...(outcome === 'failed' ? { revokePending: true } : {}),
    };
  }

  /**
   * Tells the Workspace that a channel it did not delete was removed. The
   * channel is not named: a notice is kept, and the name is YouTube data.
   */
  private async notifyAutomaticDeletion(
    integration: { id: string; organizationId: string },
    reason: YouTubeDeletionReason
  ) {
    const notice = AUTOMATIC_DELETION_NOTICES[reason];
    if (!notice) {
      return;
    }
    await this.notify(
      integration,
      notice.subject,
      `${notice.cause}, so Postaryx deleted its stored YouTube data (channel details, video IDs, upload status and tokens) and removed its scheduled posts, as YouTube API Services policy requires. Videos already on YouTube are not affected. You can connect the channel again at ${process.env.FRONTEND_URL}/launches.`
    );
  }

  /**
   * Deletes YouTube data for every YouTube channel of an organization.
   *
   * Every channel is attempted even if one fails; the first failure is
   * rethrown afterwards so the caller knows the work is incomplete.
   */
  async deleteYouTubeDataForOrganization(
    organizationId: string,
    reason: YouTubeDeletionReason
  ) {
    const ids = await this._repository.findOrganizationIntegrationIds(
      organizationId
    );

    let deleted = 0;
    let failure: unknown;

    for (const id of ids) {
      try {
        const result = await this.deleteYouTubeData(id, reason);
        deleted += result.deleted ? 1 : 0;
      } catch (err) {
        failure = failure || err;
        this.logFailure(id, reason, err);
      }
    }

    if (failure) {
      throw failure;
    }

    return { total: ids.length, deleted };
  }

  /**
   * Handles an emailed data deletion request. Without `confirm` it only lists
   * the channels that would be deleted, so the operator can check them first.
   */
  async processDeletionRequest(
    filter: { email?: string; organizationId?: string; integrationId?: string },
    confirm: boolean
  ) {
    if (!filter.email && !filter.organizationId && !filter.integrationId) {
      throw new Error('Give an email, organizationId or integrationId');
    }

    const targets = await this._repository.findRequestTargets(filter);

    if (!confirm) {
      return {
        confirmed: false,
        targets,
        deleted: 0,
        failed: [] as string[],
        pending: [] as string[],
      };
    }

    let deleted = 0;
    const failed: string[] = [];
    // Deleted, but Google did not accept the revoke yet; the daily purge
    // retries it for YOUTUBE_REVOKE_RETRY_DAYS.
    const pending: string[] = [];

    for (const target of targets) {
      try {
        // Retired first: if the deletion fails, the daily purge finishes it.
        await this._repository.retire(target.id);
        const result = await this.deleteYouTubeData(
          target.id,
          'deletion_request'
        );
        deleted += result.deleted ? 1 : 0;
        if (result.revokePending) pending.push(target.id);
      } catch (err) {
        failed.push(target.id);
        this.logFailure(target.id, 'deletion_request', err);
      }
    }

    return { confirmed: true, targets, deleted, failed, pending };
  }

  /**
   * Deletes the assistant's chat history for an organization. Used on
   * account deletion, where the whole Workspace goes.
   */
  async deleteChatHistoryForOrganization(organizationId: string) {
    await this.ignoreMissingTable(() =>
      this._repository.deleteChatHistory(organizationId)
    );
  }

  /**
   * Daily safety net, in this order:
   *
   * 0. Retries revokes Google could not accept (YouTubeRevokeQueue).
   * 1. Finishes deletions someone asked for (disconnect, account deletion,
   *    deletion request) and purges abandoned channel pickers (rows on
   *    which no channel was ever picked).
   * 2. Moves picked channels a failed refresh left in the picker state to
   *    the reconnect flow, and starts the reconnect window, with a notice,
   *    for channels flagged before the window existed.
   * 3. Checks every connected channel's grant with Google and refreshes its
   *    metadata. A refused grant is flagged for reconnect (never deleted on
   *    the spot); a flag on a channel that works again is lifted.
   * 4. Deletes channels not reconnected within 7 days (the circuit breaker
   *    can hold these until 21 days after the flag) and channels whose
   *    metadata could not be refreshed for 24 days (never held).
   * 5. Warns about channels whose metadata is 17 days old, and alerts an
   *    operator when those span too many Workspaces.
   * 6. Drops stored API responses older than 24 days, and clears video IDs
   *    not confirmed with YouTube for 24 days.
   * 7. Deletes every notification about YouTube after 24 days (they may
   *    quote a channel name, a video link or YouTube's error text), and
   *    those quoting video links once no channel needs them.
   */
  async runDailyPurge(now = new Date()) {
    const result = {
      purged: 0,
      revokePending: 0,
      revokesRetried: 0,
      revokesAbandoned: 0,
      stuckMovedToReconnect: 0,
      overdueReconnects: 0,
      windowsStarted: 0,
      refreshed: 0,
      flagged: 0,
      flagsCleared: 0,
      metadataFetchFailed: 0,
      expiredReconnects: 0,
      staleMetadata: 0,
      circuitOpen: false,
      metadataWarned: 0,
      videosRefreshed: 0,
      videosCleared: 0,
      videoRefreshFailed: 0,
      videosExpired: 0,
      failed: 0,
      errorsDeleted: 0,
      notificationsDeleted: 0,
    };
    const daysAgo = (days: number) => new Date(now.getTime() - days * DAY);

    const deleteAll = async (ids: string[], reason: YouTubeDeletionReason) => {
      for (const id of ids) {
        try {
          const { deleted, revokePending } = await this.deleteYouTubeData(
            id,
            reason
          );
          result.purged += deleted ? 1 : 0;
          result.revokePending += revokePending ? 1 : 0;
        } catch (err) {
          result.failed += 1;
          this.logFailure(id, reason, err);
        }
      }
    };

    // YOUTUBE_GOOGLE_CALLS=false (staging, local): no Google call, no
    // email. Deletions someone asked for and the database clean-ups still
    // run; the automatic ones, which depend on checking grants with Google,
    // do not.
    const googleCalls = youTubeGoogleCallsEnabled();
    if (!googleCalls) {
      this._logger.warn(
        JSON.stringify({ event: 'youtube_google_calls_disabled' })
      );
    }

    // 0. Revokes Google could not accept earlier.
    if (googleCalls) {
      await this.retryQueuedRevokes(result);
    }

    // 1. Deletions someone asked for; abandoned pickers.
    await deleteAll(
      await this._repository.findPendingPurge(
        daysAgo(YOUTUBE_ABANDONED_PICKER_DAYS)
      ),
      'safety_net'
    );

    // 2. Channels a failed refresh left in the picker state: flagged, with a
    // 7-day reconnect window and notice, like any refused grant.
    for (const row of await this._repository.findStuckPickedChannels()) {
      try {
        if (await this._repository.moveStuckChannelToReconnect(row.id)) {
          result.stuckMovedToReconnect += 1;
          await this.notifyReconnect(row);
        }
      } catch (err) {
        result.failed += 1;
        this.logFailure(row.id, 'safety_net', err);
      }
    }

    // Reconnect windows that never started.
    for (const row of await this._repository.findFlaggedWithoutWindow()) {
      try {
        if (await this._repository.startReconnectWindow(row.id)) {
          result.windowsStarted += 1;
          await this.notifyReconnect(row);
        }
      } catch (err) {
        result.failed += 1;
        this.logFailure(row.id, 'safety_net', err);
      }
    }

    // 3. Grants and metadata.
    const provider = this.provider();
    for (const integration of googleCalls
      ? await this._repository.findActive()
      : []) {
      try {
        const outcome = await this.probe(provider, integration, result);
        if (outcome === 'refreshed') result.refreshed += 1;
        if (outcome === 'refreshed_without_metadata') {
          result.refreshed += 1;
          result.metadataFetchFailed += 1;
        }
        if (outcome === 'flagged') result.flagged += 1;
        if (outcome === 'flag_cleared') result.flagsCleared += 1;
      } catch (err) {
        result.failed += 1;
        this.logFailure(integration.id, 'safety_net', err);
      }
    }

    // 4. Automatic deletions. The circuit breaker can hold expired
    // reconnects until their deadline; stale details are never held.
    const expired = googleCalls
      ? await this._repository.findExpiredReconnects(
          daysAgo(YOUTUBE_RECONNECT_WINDOW_DAYS)
        )
      : [];
    const stale = (
      googleCalls
        ? await this._repository.findStaleMetadata(
            daysAgo(YOUTUBE_DATA_MAX_AGE_DAYS)
          )
        : []
    ).filter((id) => !expired.includes(id));
    result.expiredReconnects = expired.length;
    result.staleMetadata = stale.length;

    const limit = await this.breakerLimit();
    const workspaces = await this._repository.countWorkspaces(expired);

    if (
      workspaces > limit &&
      process.env.YOUTUBE_PURGE_ALLOW_MASS_DELETION !== 'true'
    ) {
      result.circuitOpen = true;
      const overdue = await this._repository.findExpiredReconnects(
        daysAgo(YOUTUBE_RECONNECT_DEADLINE_DAYS)
      );
      result.overdueReconnects = overdue.length;
      this._logger.error(
        JSON.stringify({
          event: 'youtube_purge_circuit_open',
          expiredReconnects: expired.length,
          workspaces,
          limit,
          deletedPastDeadline: overdue.length,
        })
      );
      await deleteAll(overdue, 'reconnect_expired');
    } else {
      await deleteAll(expired, 'reconnect_expired');
    }

    const staleWorkspaces = await this._repository.countWorkspaces(stale);
    if (staleWorkspaces > limit) {
      this._logger.error(
        JSON.stringify({
          event: 'youtube_purge_mass_stale_deletion',
          staleMetadata: stale.length,
          workspaces: staleWorkspaces,
          limit,
        })
      );
    }
    await deleteAll(stale, 'stale_metadata');

    // 5. Metadata 17 days old: warn once. Many Workspaces warned in one pass
    // points at a fault on our side, 7 days before those channels are
    // deleted: alert an operator.
    const warnedWorkspaces = new Set<string>();
    for (const row of googleCalls
      ? await this._repository.findMetadataWarnings(
          daysAgo(YOUTUBE_METADATA_WARNING_DAYS)
        )
      : []) {
      try {
        if (await this._repository.markMetadataWarned(row.id)) {
          result.metadataWarned += 1;
          warnedWorkspaces.add(row.organizationId);
          await this.notify(
            row,
            'Your YouTube channel details could not be refreshed',
            `Postaryx has not been able to refresh the details of one of your YouTube channels from YouTube for ${YOUTUBE_METADATA_WARNING_DAYS} days. If they cannot be refreshed within ${
              YOUTUBE_DATA_MAX_AGE_DAYS - YOUTUBE_METADATA_WARNING_DAYS
            } days, Postaryx will delete its stored YouTube data and remove its scheduled posts, as YouTube API Services policy requires. Videos already on YouTube are not affected. Reconnecting the channel at ${process.env.FRONTEND_URL}/launches refreshes them.`
          );
        }
      } catch (err) {
        result.failed += 1;
        this.logFailure(row.id, 'safety_net', err);
      }
    }

    if (warnedWorkspaces.size > limit) {
      this._logger.error(
        JSON.stringify({
          event: 'youtube_purge_mass_metadata_warning',
          metadataWarned: result.metadataWarned,
          workspaces: warnedWorkspaces.size,
          limit,
          deletionInDays:
            YOUTUBE_DATA_MAX_AGE_DAYS - YOUTUBE_METADATA_WARNING_DAYS,
        })
      );
    }

    // 6. Stored API responses past 24 days, and video IDs not confirmed with
    // YouTube for 24 days (channels whose grant could not be used).
    const { count } = await this._repository.deleteErrorsBefore(
      daysAgo(YOUTUBE_DATA_MAX_AGE_DAYS)
    );
    result.errorsDeleted = count;
    result.videosExpired = (
      await this._repository.clearUnrefreshedVideos(
        daysAgo(YOUTUBE_DATA_MAX_AGE_DAYS)
      )
    ).count;

    // 7. Notifications about YouTube older than 24 days anywhere, and those
    // quoting a video link in Workspaces with no connected YouTube channel.
    const notices = await this._repository.deleteYouTubeNotifications(
      daysAgo(YOUTUBE_DATA_MAX_AGE_DAYS)
    );
    result.notificationsDeleted = notices.count;

    this._logger.log(JSON.stringify({ event: 'youtube_daily_purge', ...result }));

    return result;
  }

  /**
   * Checks one connected channel with Google.
   *
   * - The grant refreshes: tokens and metadata are stored. A failed metadata
   *   fetch is logged and counted, so the warning at 17 days and deletion at
   *   24 are never a surprise. A flagged channel whose grant and metadata
   *   both work again has its flag lifted.
   * - Google refuses the grant: the channel is flagged for reconnect and the
   *   Workspace told. Nothing is deleted here.
   * - Anything else (network, outage): thrown, and tried again tomorrow.
   */
  private async probe(
    provider: YouTubeProviderLike | undefined,
    integration: {
      id: string;
      organizationId: string;
      internalId: string;
      refreshToken: string | null;
      refreshNeeded: boolean;
      picture?: string | null;
    },
    counters: {
      videosRefreshed: number;
      videosCleared: number;
      videoRefreshFailed: number;
    } = { videosRefreshed: 0, videosCleared: 0, videoRefreshFailed: 0 }
  ): Promise<
    | 'refreshed'
    | 'refreshed_without_metadata'
    | 'flagged'
    | 'flag_cleared'
    | 'skipped'
  > {
    if (!provider?.refreshToken) {
      return 'skipped';
    }

    if (!integration.refreshToken) {
      // Nothing can renew this grant; treat it like a channel waiting for a
      // reconnect so it is deleted after the window.
      if (integration.refreshNeeded) return 'skipped';
      await this.flagAndNotify(integration);
      return 'flagged';
    }

    let refreshed: Awaited<ReturnType<NonNullable<YouTubeProviderLike['refreshToken']>>>;
    try {
      refreshed = await provider.refreshToken(integration.refreshToken);
    } catch (err) {
      if (integration.refreshNeeded) {
        // Still broken; its window is already running.
        return 'skipped';
      }
      if (isGrantRejected(err)) {
        await this.flagAndNotify(integration);
        return 'flagged';
      }
      // Network or Google outage: try again tomorrow.
      throw err;
    }

    let info: { name: string; picture: string; username?: string } | undefined;
    if (provider.fetchPageInformation) {
      try {
        info = await provider.fetchPageInformation(refreshed.accessToken, {
          id: integration.internalId,
        });
      } catch (err) {
        this._logger.warn(
          JSON.stringify({
            event: 'youtube_metadata_fetch_failed',
            integrationId: integration.id,
            status: (err as any)?.response?.status ?? (err as any)?.status,
          })
        );
      }
    }

    await this._repository.updateFromProbe(integration.id, {
      token: refreshed.accessToken,
      tokenExpiration: new Date(Date.now() + refreshed.expiresIn * 1000),
      refreshToken: refreshed.refreshToken,
      name: info?.name,
      picture: info?.picture,
      profile: info?.username,
    });

    await this.refreshVideoIds(provider, integration, refreshed.accessToken, counters);

    // A copy an older version stored is replaced by Google's URL; drop it.
    if (info?.picture && info.picture !== integration.picture) {
      await this.removeStoredPicture(integration.id, integration.picture);
    }

    if (!info?.name) {
      return 'refreshed_without_metadata';
    }

    if (
      integration.refreshNeeded &&
      (await this._repository.clearReconnectFlag(integration.id))
    ) {
      this._logger.log(
        JSON.stringify({
          event: 'youtube_reconnect_flag_cleared',
          integrationId: integration.id,
        })
      );
      return 'flag_cleared';
    }

    return 'refreshed';
  }

  /**
   * Flags a channel for reconnect and tells the Workspace, by in-app
   * notification and email to its members, that its YouTube data will be
   * deleted if it is not reconnected within 7 days. Only the call that sets
   * the flag notifies. A failed notice does not undo the flag.
   */
  private async flagAndNotify(integration: {
    id: string;
    organizationId: string;
  }) {
    if (await this._repository.flagForReconnect(integration.id)) {
      await this.notifyReconnect(integration);
    }
  }

  private notifyReconnect(integration: { id: string; organizationId: string }) {
    return this.notify(
      integration,
      'Your YouTube channel needs to be reconnected',
      `Postaryx can no longer refresh access to one of your YouTube channels. Please connect it again ${process.env.FRONTEND_URL}/launches. ${YOUTUBE_RECONNECT_WARNING}.`
    );
  }

  /** In-app notification plus email. Never throws: a notice is best effort. */
  private async notify(
    integration: { id: string; organizationId: string },
    subject: string,
    message: string
  ) {
    if (!this._notificationService) {
      return;
    }
    try {
      await this._notificationService.inAppNotification(
        integration.organizationId,
        subject,
        message,
        // No email where YOUTUBE_GOOGLE_CALLS is off: the Workspace's
        // members may be real users in a copy of production data.
        youTubeGoogleCallsEnabled(),
        false,
        'info'
      );
    } catch (err) {
      this._logger.warn(
        `Could not send a YouTube notice for integration ${integration.id}: ${
          (err as Error)?.message
        }`
      );
    }
  }

  /**
   * Revokes the grant at Google.
   *
   * The refresh token is used when there is one: it does not expire, whereas
   * the access token lives an hour and Google refuses to revoke with an
   * expired one, which would leave the grant in place. Revoking either token
   * ends the whole grant. Throws only if the shared-grant check cannot run.
   *
   * - `revoked`: Google accepted it, or answered that the grant is already
   *   gone (400 `invalid_token` / `invalid_grant`).
   * - `no_token`: nothing usable to revoke with; deletion goes ahead.
   * - `shared`: another live YouTube or Google Business Profile channel, in
   *   any Workspace, holds the same grant (same Google account or token).
   *   Revoking would cut it off, so Google is not called and only this
   *   channel's data is deleted. The grant is revoked with the last channel.
   * - `failed`: anything else (network, 5xx, another 400); the token is
   *   queued (YouTubeRevokeQueue) and the revoke retried daily.
   */
  private async revoke(
    integration: {
      id: string;
      rootInternalId: string | null;
      token: string;
      refreshToken: string | null;
    },
    reason: YouTubeDeletionReason
  ): Promise<'revoked' | 'no_token' | 'shared' | 'failed'> {
    const token = usableToken(integration);

    if (!this.provider()?.revokeToken || !token) {
      return 'no_token';
    }

    if (!youTubeGoogleCallsEnabled()) {
      this._logger.warn(
        JSON.stringify({
          event: 'youtube_revoke_skipped_google_calls_disabled',
          integrationId: integration.id,
          reason,
        })
      );
      return 'no_token';
    }

    if (await this.sharedGrant(integration, reason)) {
      return 'shared';
    }

    return this.revokeAtGoogle(integration.id, token);
  }

  /**
   * True, and logged, when another live channel holds the same grant, so
   * revoking it would cut that channel off.
   */
  private async sharedGrant(
    integration: {
      id: string;
      rootInternalId: string | null;
      token: string;
      refreshToken: string | null;
    },
    reason: string
  ) {
    if (!(await this._repository.sharesGrantWithLiveChannel(integration))) {
      return false;
    }
    this._logger.log(
      JSON.stringify({
        event: 'youtube_revoke_skipped_shared_grant',
        integrationId: integration.id,
        reason,
      })
    );
    return true;
  }

  private async revokeAtGoogle(
    integrationId: string,
    token: string
  ): Promise<'revoked' | 'failed'> {
    const provider = this.provider();
    if (!provider?.revokeToken) {
      return 'failed';
    }
    try {
      await provider.revokeToken(token);
      return 'revoked';
    } catch (err) {
      const { status, code } = (err || {}) as { status?: number; code?: string };
      if (status === 400 && ALREADY_REVOKED_CODES.includes(code || '')) {
        return 'revoked';
      }
      // Status only; the error can echo the token.
      this._logger.error(
        JSON.stringify({
          event: 'youtube_revoke_failed',
          integrationId,
          status,
          code,
        })
      );
      return 'failed';
    }
  }

  /** The circuit breaker's limit, in Workspaces. */
  private async breakerLimit() {
    const connected = await this._repository.countConnectedWorkspaces();
    return Math.max(
      YOUTUBE_PURGE_BREAKER_MIN,
      Math.ceil(connected * YOUTUBE_PURGE_BREAKER_SHARE)
    );
  }

  /**
   * Retries each queued revoke. An entry is dropped once Google accepts it,
   * once another live channel holds the same grant (it is revoked with the
   * last one), or on its last try (`youtube_revoke_gave_up`).
   */
  private async retryQueuedRevokes(result: {
    revokePending: number;
    revokesRetried: number;
    revokesAbandoned: number;
    failed: number;
  }) {
    for (const entry of await this._revokeQueue.list()) {
      try {
        const holder = {
          id: entry.integrationId,
          rootInternalId: entry.rootInternalId,
          token: '',
          refreshToken: entry.token,
        };
        if (await this.sharedGrant(holder, 'revoke_retry')) {
          await this._revokeQueue.remove(entry.integrationId);
          continue;
        }

        if (
          (await this.revokeAtGoogle(entry.integrationId, entry.token)) ===
          'revoked'
        ) {
          await this._revokeQueue.remove(entry.integrationId);
          result.revokesRetried += 1;
          continue;
        }

        if (entry.ttlSeconds >= 0 && entry.ttlSeconds < LAST_RETRY_SECONDS) {
          await this._revokeQueue.remove(entry.integrationId);
          result.revokesAbandoned += 1;
          this._logger.warn(
            JSON.stringify({
              event: 'youtube_revoke_gave_up',
              integrationId: entry.integrationId,
            })
          );
          continue;
        }

        result.revokePending += 1;
      } catch (err) {
        result.failed += 1;
        this.logFailure(entry.integrationId, 'revoke_retry', err);
      }
    }
  }

  /**
   * Confirms the channel's stored video IDs with YouTube: IDs that still
   * exist are marked refreshed, IDs of deleted videos are cleared (with
   * their notices). Any failure is logged and counted, never thrown: the IDs
   * are then cleared by the 30-day rule if it keeps failing.
   */
  private async refreshVideoIds(
    provider: YouTubeProviderLike,
    integration: { id: string; organizationId: string },
    accessToken: string,
    counters: {
      videosRefreshed: number;
      videosCleared: number;
      videoRefreshFailed: number;
    }
  ) {
    if (!provider.existingVideoIds) {
      return;
    }
    try {
      const stored = await this._repository.getStoredVideoIds(integration.id);
      if (!stored.length) {
        return;
      }
      const existing = new Set(
        await provider.existingVideoIds(accessToken, stored)
      );
      if (!existing.size && stored.length >= ALL_MISSING_SUSPICIOUS) {
        throw new Error(
          `YouTube returned none of ${stored.length} stored videos`
        );
      }
      const kept = stored.filter((id) => existing.has(id));
      const gone = stored.filter((id) => !existing.has(id));
      if (kept.length) {
        await this._repository.markVideosRefreshed(integration.id, kept);
      }
      if (gone.length) {
        await this._repository.clearVideos(
          integration.id,
          integration.organizationId,
          gone
        );
      }
      counters.videosRefreshed += kept.length;
      counters.videosCleared += gone.length;
    } catch (err) {
      counters.videoRefreshFailed += 1;
      this._logger.warn(
        JSON.stringify({
          event: 'youtube_video_refresh_failed',
          integrationId: integration.id,
          status: (err as any)?.response?.status ?? (err as any)?.status,
          message: (err as Error)?.message,
        })
      );
    }
  }

  /**
   * Removes a channel image from our storage. Only for a URL of our own
   * (isOwnUpload); a Google URL is never touched. Best effort: a file left
   * behind is logged, and does not undo or block the deletion.
   */
  private async removeStoredPicture(integrationId: string, url?: string | null) {
    if (!isOwnUpload(url)) {
      return;
    }
    try {
      if (await this._repository.pictureUsedElsewhere(integrationId, url!)) {
        return;
      }
      await this._storage.removeFile(url!);
    } catch (err) {
      this._logger.warn(
        JSON.stringify({
          event: 'youtube_picture_remove_failed',
          integrationId,
          message: (err as Error)?.message,
        })
      );
    }
  }

  /**
   * Mastra creates its tables itself when the assistant first starts, so an
   * install that never ran it has none and there is nothing to delete. Any
   * other database error is real and is rethrown.
   */
  private async ignoreMissingTable(run: () => Promise<unknown>) {
    try {
      await run();
    } catch (err) {
      const message = `${(err as any)?.meta?.code || ''} ${
        (err as Error)?.message || ''
      }`;
      if (message.includes('42P01') || /relation .* does not exist/.test(message)) {
        return;
      }
      throw err;
    }
  }

  private logFailure(id: string, reason: string, err: unknown) {
    this._logger.error(
      JSON.stringify({
        event: 'youtube_data_deletion_failed',
        integrationId: id,
        reason,
        message: (err as Error)?.message,
      })
    );
  }
}
