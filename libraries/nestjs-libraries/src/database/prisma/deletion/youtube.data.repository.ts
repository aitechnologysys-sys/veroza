import { Injectable } from '@nestjs/common';
import {
  PrismaRepository,
  PrismaService,
  PrismaTransaction,
} from '@gitroom/nestjs-libraries/database/prisma/prisma.service';
import { makeId } from '@gitroom/nestjs-libraries/services/make.is';
import {
  YOUTUBE_PROVIDER,
  YOUTUBE_TOMBSTONE_NAME,
  YOUTUBE_TOMBSTONE_PREFIX,
} from '@gitroom/nestjs-libraries/database/prisma/deletion/youtube.tombstone';

/** Columns the deletion service needs; nothing else is read. */
const purgeSelect = {
  id: true,
  organizationId: true,
  providerIdentifier: true,
  name: true,
  internalId: true,
  token: true,
  refreshToken: true,
  deletedAt: true,
} as const;

export type YouTubePurgeTarget = {
  id: string;
  organizationId: string;
  providerIdentifier: string;
  name: string;
  internalId: string;
  token: string;
  refreshToken: string | null;
  deletedAt: Date | null;
};

/**
 * Text that marks a notification as quoting a YouTube video: the publish
 * notice reads "Your post has been published on Youtube at <releaseURL>".
 */
export const YOUTUBE_VIDEO_LINK_PATTERNS = [
  'youtube.com/watch',
  'youtu.be/',
  'youtube.com/shorts',
];

const notTombstoned = {
  NOT: {
    AND: [
      { name: YOUTUBE_TOMBSTONE_NAME },
      { internalId: { startsWith: YOUTUBE_TOMBSTONE_PREFIX } },
    ],
  },
};

/**
 * Database access for YouTube data deletion.
 *
 * The schema has no `onDelete` cascades, so nothing here relies on one: every
 * table that holds YouTube-derived values is written explicitly.
 */
@Injectable()
export class YouTubeDataRepository {
  constructor(
    private _integration: PrismaRepository<'integration'>,
    private _posts: PrismaRepository<'post'>,
    private _errors: PrismaRepository<'errors'>,
    private _transaction: PrismaTransaction,
    private _prisma: PrismaService
  ) {}

  /** Looks a row up by id alone: deletion must reach soft-deleted rows too. */
  findIntegration(id: string): Promise<YouTubePurgeTarget | null> {
    return this._integration.model.integration.findUnique({
      where: { id },
      select: purgeSelect,
    });
  }

  /** Every YouTube row of an organization that still holds YouTube data. */
  findOrganizationIntegrationIds(organizationId: string) {
    return this._integration.model.integration
      .findMany({
        where: {
          organizationId,
          providerIdentifier: YOUTUBE_PROVIDER,
          ...notTombstoned,
        },
        select: { id: true },
      })
      .then((rows) => rows.map((r) => r.id));
  }

  /**
   * YouTube rows that should no longer hold data: disconnected channels,
   * channels of deleted organizations, and channels that have been waiting
   * for a reconnect since before `refreshNeededBefore`.
   */
  findPendingPurge(refreshNeededBefore: Date) {
    return this._integration.model.integration
      .findMany({
        where: {
          providerIdentifier: YOUTUBE_PROVIDER,
          ...notTombstoned,
          OR: [
            { deletedAt: { not: null } },
            { organization: { deletedAt: { not: null } } },
            {
              refreshNeeded: true,
              refreshNeededAt: { lt: refreshNeededBefore },
            },
          ],
        },
        select: { id: true },
      })
      .then((rows) => rows.map((r) => r.id));
  }

  /**
   * Connected YouTube channels whose metadata has not been refreshed since
   * the cutoff. A channel never refreshed counts from when it was connected.
   */
  findStaleMetadata(cutoff: Date) {
    return this._integration.model.integration
      .findMany({
        where: {
          providerIdentifier: YOUTUBE_PROVIDER,
          deletedAt: null,
          ...notTombstoned,
          OR: [
            { metadataRefreshedAt: { lt: cutoff } },
            { metadataRefreshedAt: null, createdAt: { lt: cutoff } },
          ],
        },
        select: { id: true },
      })
      .then((rows) => rows.map((r) => r.id));
  }

  /** Connected YouTube channels whose grant the daily job checks. */
  findActive() {
    return this._integration.model.integration.findMany({
      where: {
        providerIdentifier: YOUTUBE_PROVIDER,
        deletedAt: null,
        inBetweenSteps: false,
        refreshNeeded: false,
        organization: { deletedAt: null },
      },
      select: {
        id: true,
        organizationId: true,
        internalId: true,
        refreshToken: true,
      },
    });
  }

  getPostIds(integrationId: string) {
    return this._posts.model.post
      .findMany({ where: { integrationId }, select: { id: true } })
      .then((rows) => rows.map((r) => r.id));
  }

  /**
   * The video IDs and URLs YouTube returned for this channel's posts. Read
   * before the scrub, which clears them, so the notifications quoting them
   * can be found.
   */
  getVideoRefs(integrationId: string) {
    return this._posts.model.post
      .findMany({
        where: {
          integrationId,
          OR: [{ releaseId: { not: null } }, { releaseURL: { not: null } }],
        },
        select: { releaseId: true, releaseURL: true },
      })
      .then((rows) => [
        ...new Set(
          rows
            .flatMap((r) => [r.releaseId, r.releaseURL])
            .filter((v): v is string => !!v && v.trim().length > 0)
        ),
      ]);
  }

  /**
   * Daily safety net for notifications that quote a YouTube video link:
   * deletes those in Workspaces with no connected YouTube channel left, and
   * any older than the cutoff. Catches notices from before per-channel
   * cleanup existed, and any a per-channel cleanup could not match.
   */
  deleteYouTubeNotifications(cutoff: Date) {
    return this._prisma.notifications.deleteMany({
      where: {
        AND: [
          {
            OR: YOUTUBE_VIDEO_LINK_PATTERNS.flatMap((pattern) => [
              { content: { contains: pattern, mode: 'insensitive' as const } },
              { link: { contains: pattern, mode: 'insensitive' as const } },
            ]),
          },
          {
            OR: [
              { createdAt: { lt: cutoff } },
              {
                organization: {
                  Integration: {
                    none: { providerIdentifier: YOUTUBE_PROVIDER, deletedAt: null },
                  },
                },
              },
            ],
          },
        ],
      },
    });
  }

  /**
   * Deletes every YouTube-derived value held against one integration, in one
   * transaction so a failure leaves nothing half-done.
   *
   * - `Errors`: removed. Their `body` is the YouTube API request/response.
   * - `Post`: the YouTube receipts (`releaseId` = video ID, `releaseURL`,
   *   `error` = API error text) are cleared and the post is retired. The
   *   customer's own text and settings stay, as with the Meta scrub.
   * - Plugs, their stored data and webhook links: removed.
   * - `Notifications` quoting one of the channel's videos: removed.
   * - `Integration`: turned into a tombstone (see youtube.tombstone.ts).
   */
  async purgeIntegration(
    id: string,
    postIds: string[],
    notices: { organizationId: string; videoRefs: string[] } = {
      organizationId: '',
      videoRefs: [],
    }
  ) {
    const now = new Date();

    await this._transaction.model.$transaction([
      // Publish notices quote the video URL; matched on the IDs and URLs
      // read before the scrub, within this channel's Workspace only.
      ...(notices.organizationId && notices.videoRefs.length
        ? [
            this._prisma.notifications.deleteMany({
              where: {
                organizationId: notices.organizationId,
                OR: notices.videoRefs.flatMap((ref) => [
                  { content: { contains: ref } },
                  { link: { contains: ref } },
                ]),
              },
            }),
          ]
        : []),
      this._errors.model.errors.deleteMany({
        where: { postId: { in: postIds } },
      }),
      this._posts.model.post.updateMany({
        where: { integrationId: id },
        data: { releaseId: null, releaseURL: null, error: null },
      }),
      this._posts.model.post.updateMany({
        where: { integrationId: id, deletedAt: null },
        data: { deletedAt: now },
      }),
      this._prisma.exisingPlugData.deleteMany({
        where: { integrationId: id },
      }),
      this._prisma.plugs.deleteMany({ where: { integrationId: id } }),
      this._prisma.integrationsWebhooks.deleteMany({
        where: { integrationId: id },
      }),
      this._integration.model.integration.update({
        where: { id },
        data: {
          token: '',
          refreshToken: null,
          tokenExpiration: null,
          refreshNeeded: false,
          refreshNeededAt: null,
          metadataRefreshedAt: null,
          inBetweenSteps: false,
          disabled: true,
          name: YOUTUBE_TOMBSTONE_NAME,
          customName: null,
          internalId: `${YOUTUBE_TOMBSTONE_PREFIX}${makeId(10)}`,
          rootInternalId: null,
          picture: null,
          profile: null,
          customInstanceDetails: null,
          additionalSettings: '[]',
        },
      }),
      // A separate write so an already-set deletedAt keeps its original date.
      this._integration.model.integration.updateMany({
        where: { id, deletedAt: null },
        data: { deletedAt: now },
      }),
    ]);
  }

  /**
   * Removes AI-assistant messages that mention one channel.
   *
   * The assistant's `integrationList` tool returns channel ids, names and
   * pictures, and Mastra stores tool output in the thread. Mastra owns these
   * tables, so they are reached with SQL rather than generated models.
   */
  deleteChatMessagesMentioning(organizationId: string, integrationId: string) {
    return this._prisma.$executeRaw`
      DELETE FROM mastra_messages
      WHERE thread_id IN (
        SELECT id FROM mastra_threads WHERE "resourceId" = ${organizationId}
      )
      AND content LIKE ${'%' + integrationId + '%'}`;
  }

  /** Removes the AI assistant's whole history for an organization. */
  async deleteChatHistory(organizationId: string) {
    await this._prisma.$executeRaw`
      DELETE FROM mastra_messages
      WHERE thread_id IN (
        SELECT id FROM mastra_threads WHERE "resourceId" = ${organizationId}
      )`;
    await this._prisma
      .$executeRaw`DELETE FROM mastra_threads WHERE "resourceId" = ${organizationId}`;
    await this._prisma
      .$executeRaw`DELETE FROM mastra_resources WHERE id = ${organizationId}`;
  }

  /** Stores a refreshed access token and channel metadata. */
  updateFromProbe(
    id: string,
    data: {
      token: string;
      tokenExpiration: Date;
      refreshToken?: string;
      name?: string;
      picture?: string;
      profile?: string;
    }
  ) {
    return this._integration.model.integration.updateMany({
      // Never write onto a row that was deleted while the probe ran.
      where: { id, deletedAt: null },
      data: {
        token: data.token,
        tokenExpiration: data.tokenExpiration,
        ...(data.refreshToken ? { refreshToken: data.refreshToken } : {}),
        ...(data.name ? { name: data.name } : {}),
        ...(data.picture ? { picture: data.picture } : {}),
        ...(data.profile ? { profile: data.profile } : {}),
        ...(data.name ? { metadataRefreshedAt: new Date() } : {}),
      },
    });
  }

  /**
   * Marks a channel as needing a reconnect and starts its 7-day window, the
   * same state a failed refresh leaves it in. Returns true only for the call
   * that flipped the flag, so the Workspace is notified once.
   */
  async flagForReconnect(id: string) {
    const { count } = await this._integration.model.integration.updateMany({
      where: { id, refreshNeeded: false },
      data: { refreshNeeded: true, refreshNeededAt: new Date() },
    });
    return count === 1;
  }

  /**
   * YouTube channels that still hold data, for an operator handling an
   * emailed deletion request. The email matches any sign-in method, and every
   * Workspace the person belongs to is included.
   */
  findRequestTargets(filter: {
    email?: string;
    organizationId?: string;
    integrationId?: string;
  }) {
    return this._integration.model.integration.findMany({
      where: {
        providerIdentifier: YOUTUBE_PROVIDER,
        ...notTombstoned,
        ...(filter.integrationId ? { id: filter.integrationId } : {}),
        ...(filter.organizationId
          ? { organizationId: filter.organizationId }
          : {}),
        ...(filter.email
          ? {
              organization: {
                users: {
                  some: {
                    user: {
                      email: { equals: filter.email, mode: 'insensitive' },
                    },
                  },
                },
              },
            }
          : {}),
      },
      select: {
        id: true,
        organizationId: true,
        name: true,
        deletedAt: true,
      },
    });
  }

  /** Marks a row deleted, which also queues it for the daily purge. */
  retire(id: string) {
    return this._integration.model.integration.updateMany({
      where: { id, deletedAt: null },
      data: { deletedAt: new Date() },
    });
  }

  /**
   * Stored YouTube API responses older than the cutoff: the `Errors` rows,
   * and the error text kept on a failed post.
   */
  async deleteErrorsBefore(cutoff: Date) {
    const errors = await this._errors.model.errors.deleteMany({
      where: { platform: YOUTUBE_PROVIDER, createdAt: { lt: cutoff } },
    });
    await this._posts.model.post.updateMany({
      where: {
        error: { not: null },
        updatedAt: { lt: cutoff },
        integration: { providerIdentifier: YOUTUBE_PROVIDER },
      },
      data: { error: null },
    });
    return errors;
  }
}
