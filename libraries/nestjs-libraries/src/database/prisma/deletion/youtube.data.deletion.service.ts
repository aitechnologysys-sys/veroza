import { Injectable, Logger } from '@nestjs/common';
import { IntegrationManager } from '@gitroom/nestjs-libraries/integrations/integration.manager';
import { AnalyticsCacheService } from '@gitroom/nestjs-libraries/redis/analytics.cache.service';
import { NotificationService } from '@gitroom/nestjs-libraries/database/prisma/notifications/notification.service';
import { YouTubeDataRepository } from '@gitroom/nestjs-libraries/database/prisma/deletion/youtube.data.repository';
import {
  YOUTUBE_PROVIDER,
  YOUTUBE_RECONNECT_WARNING,
  isYouTubeTombstone,
} from '@gitroom/nestjs-libraries/database/prisma/deletion/youtube.tombstone';

const DAY = 24 * 60 * 60 * 1000;

/** A channel waiting for a reconnect longer than this is deleted. */
export const YOUTUBE_RECONNECT_WINDOW_DAYS = 7;

/** Stored YouTube API responses older than this are deleted. */
export const YOUTUBE_API_DATA_MAX_AGE_DAYS = 30;

/**
 * How long a retired channel waits for Google to accept the revoke. The
 * daily purge retries until then, then deletes without it, so deletion
 * always finishes within the 7 days YouTube API Services policy allows.
 */
export const YOUTUBE_REVOKE_RETRY_DAYS = 5;

/** Google's answers to a revoke that mean the grant is already gone. */
const ALREADY_REVOKED_CODES = ['invalid_token', 'invalid_grant'];

export type YouTubeDeletionResult = {
  deleted: boolean;
  revoked: boolean;
  /** Google could not be reached; the row is retired and retried daily. */
  revokePending?: boolean;
};

export type YouTubeDeletionReason =
  | 'disconnect'
  | 'account_deletion'
  | 'deletion_request'
  | 'google_revoked'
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
};

/**
 * True when Google says the grant itself is gone: the user removed Postaryx
 * from their Google Account permissions, or the token was revoked.
 *
 * `invalid_rapt` is excluded. It is also an `invalid_grant`, but it means a
 * Google Workspace session policy wants the user to sign in again, not that
 * access was revoked. Those channels are flagged for reconnect instead, and
 * deleted by the daily job if they are not reconnected within 7 days.
 */
export const isRevokedGrant = (err: any): boolean => {
  const data = err?.response?.data || {};
  const text = [
    data.error,
    data.error_subtype,
    data.error_description,
    err?.message,
  ]
    .filter(Boolean)
    .join(' ');

  return text.includes('invalid_grant') && !text.includes('invalid_rapt');
};

/**
 * Deletes the YouTube Authorized Data Postaryx stores, as YouTube API Services
 * policy requires: within 7 days of a disconnect, a revocation, a deletion
 * request or an account deletion.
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

  constructor(
    private _repository: YouTubeDataRepository,
    private _integrationManager: IntegrationManager,
    private _analyticsCacheService: AnalyticsCacheService,
    private _notificationService?: NotificationService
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
   * The grant is revoked at Google first. If Google cannot be reached, the
   * row is retired and kept, tokens included, so the daily purge can retry
   * the revoke; once it has been retired for YOUTUBE_REVOKE_RETRY_DAYS the
   * data is deleted without the revoke.
   */
  async deleteYouTubeData(
    integrationId: string,
    reason: YouTubeDeletionReason,
    now = new Date()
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
    const outcome = await this.revoke(integration);
    const revoked = outcome === 'revoked';

    if (outcome === 'failed') {
      const retiredAt = integration.deletedAt;
      const giveUpAt = retiredAt
        ? retiredAt.getTime() + YOUTUBE_REVOKE_RETRY_DAYS * DAY
        : undefined;

      if (!giveUpAt || now.getTime() < giveUpAt) {
        if (!retiredAt) {
          await this._repository.retire(integration.id);
        }
        this._logger.warn(
          JSON.stringify({
            event: 'youtube_revoke_retry_pending',
            integrationId: integration.id,
            reason,
            retiredAt: (retiredAt || now).toISOString(),
          })
        );
        return { deleted: false, revoked: false, revokePending: true };
      }

      this._logger.warn(
        JSON.stringify({
          event: 'youtube_revoke_gave_up',
          integrationId: integration.id,
          reason,
          retiredAt: retiredAt!.toISOString(),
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
    });

    // Cached analytics expire within an hour anyway; clearing them makes the
    // deletion immediate. An unfinished sweep is a failure, so it is retried.
    const cache = await this._analyticsCacheService.clearIntegrationAnalytics(
      integration.organizationId,
      integration.id,
      postIds
    );

    if (cache.truncated) {
      throw new Error(
        `YouTube analytics cache cleanup was incomplete for integration ${integration.id}`
      );
    }

    this._logger.log(
      JSON.stringify({
        event: 'youtube_data_deleted',
        integrationId: integration.id,
        reason,
        revoked,
        posts: postIds.length,
      })
    );

    return { deleted: true, revoked };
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
    // Retired, waiting for Google to accept the revoke; the daily purge
    // finishes these within YOUTUBE_REVOKE_RETRY_DAYS.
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
   * Daily safety net. Deletes YouTube data that should already be gone,
   * detects grants revoked from the Google side, keeps stored channel
   * metadata fresh (no older than 30 days), drops stored API responses
   * older than 30 days, and deletes notifications quoting YouTube video
   * links once no channel needs them or after 30 days.
   */
  async runDailyPurge(now = new Date()) {
    const result = {
      purged: 0,
      revokePending: 0,
      revokedAtGoogle: 0,
      refreshed: 0,
      flagged: 0,
      failed: 0,
      errorsDeleted: 0,
      notificationsDeleted: 0,
    };

    // 1. Disconnected channels, deleted organizations, expired reconnects.
    const pending = await this._repository.findPendingPurge(
      new Date(now.getTime() - YOUTUBE_RECONNECT_WINDOW_DAYS * DAY)
    );

    for (const id of pending) {
      try {
        const { deleted, revokePending } = await this.deleteYouTubeData(
          id,
          'safety_net',
          now
        );
        result.purged += deleted ? 1 : 0;
        result.revokePending += revokePending ? 1 : 0;
      } catch (err) {
        result.failed += 1;
        this.logFailure(id, 'safety_net', err);
      }
    }

    // 2. Connected channels: check the grant, refresh channel metadata.
    const provider = this.provider();
    const active = await this._repository.findActive();

    for (const integration of active) {
      try {
        const outcome = await this.probe(provider, integration);
        if (outcome === 'revoked') result.revokedAtGoogle += 1;
        if (outcome === 'refreshed') result.refreshed += 1;
        if (outcome === 'flagged') result.flagged += 1;
      } catch (err) {
        result.failed += 1;
        this.logFailure(integration.id, 'safety_net', err);
      }
    }

    // 3. Channels whose metadata could not be refreshed for 30 days. Stored
    // YouTube data must be refreshed or deleted; this is the "deleted" side.
    const stale = await this._repository.findStaleMetadata(
      new Date(now.getTime() - YOUTUBE_API_DATA_MAX_AGE_DAYS * DAY)
    );

    for (const id of stale) {
      try {
        const { deleted, revokePending } = await this.deleteYouTubeData(
          id,
          'stale_metadata',
          now
        );
        result.purged += deleted ? 1 : 0;
        result.revokePending += revokePending ? 1 : 0;
      } catch (err) {
        result.failed += 1;
        this.logFailure(id, 'stale_metadata', err);
      }
    }

    // 4. Stored API responses past 30 days.
    const { count } = await this._repository.deleteErrorsBefore(
      new Date(now.getTime() - YOUTUBE_API_DATA_MAX_AGE_DAYS * DAY)
    );
    result.errorsDeleted = count;

    // 5. Notifications quoting a YouTube video link, in Workspaces with no
    // connected YouTube channel, or older than 30 days anywhere.
    const notices = await this._repository.deleteYouTubeNotifications(
      new Date(now.getTime() - YOUTUBE_API_DATA_MAX_AGE_DAYS * DAY)
    );
    result.notificationsDeleted = notices.count;

    this._logger.log(JSON.stringify({ event: 'youtube_daily_purge', ...result }));

    return result;
  }

  /**
   * Handles a failed token refresh reported by the refresh service. Returns
   * true when the failure meant the grant was revoked: the data is deleted,
   * or, if Google could not confirm the revoke, the channel is retired and
   * the daily purge deletes it within YOUTUBE_REVOKE_RETRY_DAYS.
   */
  async handleRefreshFailure(integrationId: string, err: unknown) {
    if (!isRevokedGrant(err)) {
      return false;
    }

    await this.deleteYouTubeData(integrationId, 'google_revoked');
    return true;
  }

  private async probe(
    provider: YouTubeProviderLike | undefined,
    integration: {
      id: string;
      organizationId: string;
      internalId: string;
      refreshToken: string | null;
    }
  ): Promise<'revoked' | 'refreshed' | 'flagged' | 'skipped'> {
    if (!provider?.refreshToken) {
      return 'skipped';
    }

    if (!integration.refreshToken) {
      // Nothing can renew this grant; treat it like a channel waiting for a
      // reconnect so it is deleted after the window.
      await this.flagAndNotify(integration);
      return 'flagged';
    }

    let refreshed: Awaited<ReturnType<NonNullable<YouTubeProviderLike['refreshToken']>>>;
    try {
      refreshed = await provider.refreshToken(integration.refreshToken);
    } catch (err) {
      if (isRevokedGrant(err)) {
        await this.deleteYouTubeData(integration.id, 'google_revoked');
        return 'revoked';
      }
      if (`${(err as any)?.response?.data?.error_subtype || ''} ${(err as any)?.message || ''}`.includes('invalid_rapt')) {
        await this.flagAndNotify(integration);
        return 'flagged';
      }
      // Network or Google outage: try again tomorrow.
      throw err;
    }

    const info = provider.fetchPageInformation
      ? await provider
          .fetchPageInformation(refreshed.accessToken, {
            id: integration.internalId,
          })
          .catch(() => undefined)
      : undefined;

    await this._repository.updateFromProbe(integration.id, {
      token: refreshed.accessToken,
      tokenExpiration: new Date(Date.now() + refreshed.expiresIn * 1000),
      refreshToken: refreshed.refreshToken,
      name: info?.name,
      picture: info?.picture,
      profile: info?.username,
    });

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
    const flagged = await this._repository.flagForReconnect(integration.id);
    if (!flagged || !this._notificationService) {
      return;
    }

    try {
      await this._notificationService.inAppNotification(
        integration.organizationId,
        'Your YouTube channel needs to be reconnected',
        `Postaryx can no longer refresh access to one of your YouTube channels. Please connect it again ${process.env.FRONTEND_URL}/launches. ${YOUTUBE_RECONNECT_WARNING}.`,
        true,
        false,
        'info'
      );
    } catch (err) {
      this._logger.warn(
        `Could not send the reconnect notice for integration ${integration.id}: ${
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
   * ends the whole grant. Never throws.
   *
   * - `revoked`: Google accepted it, or answered that the grant is already
   *   gone (400 `invalid_token` / `invalid_grant`).
   * - `no_token`: nothing usable to revoke with; deletion goes ahead.
   * - `failed`: anything else (network, 5xx, another 400); retried daily.
   */
  private async revoke(integration: {
    id: string;
    token: string;
    refreshToken: string | null;
  }): Promise<'revoked' | 'no_token' | 'failed'> {
    const provider = this.provider();
    // Rows from accounts deleted before this service existed hold an MD5 of
    // each token instead of the token. A hash cannot revoke anything and is
    // not sent to Google.
    const usable = (value: string | null) =>
      value && !/^[0-9a-f]{32}$/.test(value) ? value : undefined;
    const token = usable(integration.refreshToken) || usable(integration.token);

    if (!provider?.revokeToken || !token) {
      return 'no_token';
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
          integrationId: integration.id,
          status,
          code,
        })
      );
      return 'failed';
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
