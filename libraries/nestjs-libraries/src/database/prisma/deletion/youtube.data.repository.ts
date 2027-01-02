import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  ENCRYPTED_PREFIX,
  EncryptionService,
} from '@gitroom/nestjs-libraries/services/encryption.service';
import {
  PrismaRepository,
  PrismaService,
  PrismaTransaction,
} from '@gitroom/nestjs-libraries/database/prisma/prisma.service';
import {
  GOOGLE_GRANT_PROVIDERS,
  isNeverPickedYouTubeRow,
  tombstoneIdentity,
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
  rootInternalId: true,
  picture: true,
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
  rootInternalId: string | null;
  picture: string | null;
  token: string;
  refreshToken: string | null;
  deletedAt: Date | null;
};

/** Roles that may ask for a Workspace's YouTube data to be deleted. */
export const DELETION_REQUEST_ROLES = ['SUPERADMIN', 'ADMIN'] as const;

/**
 * Text that marks a notification as quoting a YouTube video: the publish
 * notice reads "Your post has been published on Youtube at <releaseURL>".
 */
export const YOUTUBE_VIDEO_LINK_PATTERNS = [
  'youtube.com/watch',
  'youtu.be/',
  'youtube.com/shorts',
];

/**
 * Text that marks a notification as being about YouTube: post and refresh
 * notices name the provider ("youtube"/"Youtube"), and may quote the
 * channel's name or YouTube's error text.
 */
const YOUTUBE_MENTION_PATTERNS = ['youtube', 'youtu.be'];

const mentions = (patterns: string[]) => ({
  OR: patterns.flatMap((pattern) => [
    { content: { contains: pattern, mode: 'insensitive' as const } },
    { link: { contains: pattern, mode: 'insensitive' as const } },
  ]),
});

const notTombstoned = {
  NOT: {
    AND: [
      { name: YOUTUBE_TOMBSTONE_NAME },
      { internalId: { startsWith: YOUTUBE_TOMBSTONE_PREFIX } },
    ],
  },
};

/** A connected YouTube channel: picked, not deleted, Workspace alive. */
const connected: Prisma.IntegrationWhereInput = {
  providerIdentifier: YOUTUBE_PROVIDER,
  deletedAt: null,
  inBetweenSteps: false,
  organization: { deletedAt: null },
  ...notTombstoned,
};

/** Metadata last refreshed (or, never refreshed, connected) before cutoff. */
const staleSince = (cutoff: Date): Prisma.IntegrationWhereInput => ({
  OR: [
    { metadataRefreshedAt: { lt: cutoff } },
    { metadataRefreshedAt: null, createdAt: { lt: cutoff } },
  ],
});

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
    private _prisma: PrismaService,
    private _encryptionService: EncryptionService
  ) {}

  /** Looks a row up by id alone: deletion must reach soft-deleted rows too. */
  async findIntegration(id: string): Promise<YouTubePurgeTarget | null> {
    const row = await this._integration.model.integration.findUnique({
      where: { id },
      select: purgeSelect,
    });
    return row && this.readableTokens(row);
  }

  private readableTokens<
    T extends { token: string; refreshToken: string | null }
  >(row: T) {
    return this._encryptionService.decryptReadable(row, [
      'token',
      'refreshToken',
    ]);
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
   * YouTube rows whose deletion someone asked for: disconnected channels,
   * channels of deleted organizations, and channel pickers abandoned before
   * `abandonedPickerBefore` (a login whose channel was never picked).
   *
   * A picker row counts only if no channel was ever picked on it
   * (isNeverPickedYouTubeRow). A picked channel in the picker state is a
   * live channel a failed refresh put there: findStuckPickedChannels hands
   * it to the reconnect flow instead.
   */
  async findPendingPurge(abandonedPickerBefore: Date) {
    const rows = await this._integration.model.integration.findMany({
      where: {
        providerIdentifier: YOUTUBE_PROVIDER,
        ...notTombstoned,
        OR: [
          { deletedAt: { not: null } },
          { organization: { deletedAt: { not: null } } },
          {
            inBetweenSteps: true,
            // updatedAt, not createdAt: a reconnect puts an old row back
            // into the picker.
            updatedAt: { lt: abandonedPickerBefore },
          },
        ],
      },
      select: {
        id: true,
        internalId: true,
        rootInternalId: true,
        inBetweenSteps: true,
        deletedAt: true,
        organization: { select: { deletedAt: true } },
      },
    });

    return rows
      .filter(
        (row) =>
          row.deletedAt ||
          row.organization?.deletedAt ||
          isNeverPickedYouTubeRow(row)
      )
      .map((row) => row.id);
  }

  /**
   * Live channels stuck in the picker state although a channel was picked:
   * before the fix in RefreshIntegrationService.setBetweenSteps, a failed
   * refresh during a post put them there.
   */
  async findStuckPickedChannels() {
    const rows = await this._integration.model.integration.findMany({
      where: {
        providerIdentifier: YOUTUBE_PROVIDER,
        deletedAt: null,
        inBetweenSteps: true,
        organization: { deletedAt: null },
        ...notTombstoned,
      },
      select: {
        id: true,
        organizationId: true,
        internalId: true,
        rootInternalId: true,
      },
    });
    return rows.filter((row) => !isNeverPickedYouTubeRow(row));
  }

  /**
   * Moves a stuck channel to the reconnect flow: out of the picker state,
   * flagged, with its 7-day window started (kept if one is already running).
   * True only for the call that moved it.
   */
  async moveStuckChannelToReconnect(id: string) {
    const { count } = await this._integration.model.integration.updateMany({
      where: { id, deletedAt: null, inBetweenSteps: true },
      data: { inBetweenSteps: false, refreshNeeded: true },
    });
    if (count !== 1) {
      return false;
    }
    await this._integration.model.integration.updateMany({
      where: { id, refreshNeededAt: null },
      data: { refreshNeededAt: new Date() },
    });
    return true;
  }

  /** Connected channels that have waited for a reconnect since the cutoff. */
  findExpiredReconnects(refreshNeededBefore: Date) {
    return this._integration.model.integration
      .findMany({
        where: {
          ...connected,
          refreshNeeded: true,
          refreshNeededAt: { lt: refreshNeededBefore },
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
        where: { ...connected, ...staleSince(cutoff) },
        select: { id: true },
      })
      .then((rows) => rows.map((r) => r.id));
  }

  /**
   * Connected channels stale since the cutoff whose Workspace has not yet
   * been warned. A successful refresh clears the warning.
   */
  findMetadataWarnings(cutoff: Date) {
    return this._integration.model.integration.findMany({
      where: { ...connected, metadataWarnedAt: null, ...staleSince(cutoff) },
      select: { id: true, organizationId: true },
    });
  }

  /** True only for the call that recorded the warning, so it is sent once. */
  async markMetadataWarned(id: string) {
    const { count } = await this._integration.model.integration.updateMany({
      where: { id, deletedAt: null, metadataWarnedAt: null },
      data: { metadataWarnedAt: new Date() },
    });
    return count === 1;
  }

  /** Connected channels: the denominator for the purge's circuit breaker. */
  countConnected() {
    return this._integration.model.integration.count({ where: connected });
  }

  /** Workspaces with at least one connected YouTube channel. */
  countConnectedWorkspaces() {
    return this._integration.model.integration
      .findMany({
        where: connected,
        select: { organizationId: true },
        distinct: ['organizationId'],
      })
      .then((rows) => rows.length);
  }

  /** How many Workspaces these channels belong to. */
  countWorkspaces(ids: string[]) {
    if (!ids.length) {
      return Promise.resolve(0);
    }
    return this._integration.model.integration
      .findMany({
        where: { id: { in: ids } },
        select: { organizationId: true },
        distinct: ['organizationId'],
      })
      .then((rows) => rows.length);
  }

  /**
   * Connected YouTube channels whose grant the daily job checks, including
   * those flagged for reconnect: a flag left by a passing failure is lifted
   * when the grant turns out to work.
   */
  async findActive() {
    const rows = await this._integration.model.integration.findMany({
      where: connected,
      select: {
        id: true,
        organizationId: true,
        internalId: true,
        refreshToken: true,
        refreshNeeded: true,
        picture: true,
      },
    });
    return Promise.all(
      rows.map((row) =>
        this._encryptionService.decryptReadable(row, ['refreshToken'])
      )
    );
  }

  /** Lifts a reconnect flag. Never touches a row deleted meanwhile. */
  async clearReconnectFlag(id: string) {
    const { count } = await this._integration.model.integration.updateMany({
      where: { id, deletedAt: null, refreshNeeded: true },
      data: { refreshNeeded: false, refreshNeededAt: null },
    });
    return count === 1;
  }

  /**
   * Channels flagged for reconnect before the reconnect window existed (no
   * `refreshNeededAt`). Their window has to start, with a notice, before the
   * purge may delete them.
   */
  findFlaggedWithoutWindow() {
    return this._integration.model.integration.findMany({
      where: { ...connected, refreshNeeded: true, refreshNeededAt: null },
      select: { id: true, organizationId: true },
    });
  }

  /** Starts the window once; true only for the call that started it. */
  async startReconnectWindow(id: string) {
    const { count } = await this._integration.model.integration.updateMany({
      where: { id, deletedAt: null, refreshNeeded: true, refreshNeededAt: null },
      data: { refreshNeededAt: new Date() },
    });
    return count === 1;
  }

  /**
   * True when another live channel holds the same Google grant: a YouTube or
   * Google Business Profile row, in any Workspace, connected with the same
   * Google account or carrying the same token. Revoking would cut it off.
   *
   * Picker rows (`inBetweenSteps`) do not count: a channel was never picked
   * on them, and an abandoned one is purged on its own.
   */
  async sharesGrantWithLiveChannel(target: {
    id: string;
    rootInternalId: string | null;
    token: string;
    refreshToken: string | null;
  }) {
    const same = [
      ...(target.rootInternalId ? [{ rootInternalId: target.rootInternalId }] : []),
      ...(target.refreshToken ? [{ refreshToken: target.refreshToken }] : []),
      ...(target.token ? [{ token: target.token }] : []),
    ];
    if (!same.length) {
      return false;
    }

    const live: Prisma.IntegrationWhereInput = {
      id: { not: target.id },
      providerIdentifier: { in: GOOGLE_GRANT_PROVIDERS },
      deletedAt: null,
      inBetweenSteps: false,
      organization: { deletedAt: null },
      ...notTombstoned,
    };
    const count = await this._integration.model.integration.count({
      where: { ...live, OR: same },
    });
    if (count > 0) {
      return true;
    }

    // The same token is stored as a different value on every channel once it is
    // encrypted, so the database cannot compare those.
    const encrypted = await this._integration.model.integration.findMany({
      where: {
        ...live,
        OR: [
          { token: { startsWith: ENCRYPTED_PREFIX } },
          { refreshToken: { startsWith: ENCRYPTED_PREFIX } },
        ],
      },
      select: { token: true, refreshToken: true },
    });
    const rows = await Promise.all(
      encrypted.map((row) => this.readableTokens(row))
    );
    return rows.some(
      (row) =>
        (!!row.refreshToken && row.refreshToken === target.refreshToken) ||
        (!!row.token && row.token === target.token)
    );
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
   * Daily safety net for notifications about YouTube: deletes every one
   * older than the cutoff (they may quote a channel's name, a video link or
   * YouTube's error text), and those quoting a video link in Workspaces with
   * no connected YouTube channel left. Catches notices from before
   * per-channel cleanup existed, and any a per-channel cleanup could not
   * match.
   */
  deleteYouTubeNotifications(cutoff: Date) {
    return this._prisma.notifications.deleteMany({
      where: {
        OR: [
          {
            AND: [
              mentions(YOUTUBE_MENTION_PATTERNS),
              { createdAt: { lt: cutoff } },
            ],
          },
          {
            AND: [
              mentions(YOUTUBE_VIDEO_LINK_PATTERNS),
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
   * Which of the Workspace's YouTube notices go with one deleted channel:
   * every notice about YouTube that does not name a YouTube channel still
   * live in the Workspace. A notice without a channel name (YouTube's error
   * text, "could not refresh your youtube channel") cannot be tied to one
   * channel, so it goes too; the in-app copy of another channel's reconnect
   * notice may go with it (its email was sent, and the channel stays
   * flagged). With no YouTube channel left, every notice about YouTube goes.
   */
  private async channelNoticeFilter(
    id: string,
    organizationId: string
  ): Promise<Prisma.NotificationsWhereInput> {
    const remaining = await this._integration.model.integration.findMany({
      where: {
        id: { not: id },
        organizationId,
        providerIdentifier: YOUTUBE_PROVIDER,
        deletedAt: null,
        ...notTombstoned,
      },
      select: { name: true },
    });
    const names = [
      ...new Set(
        remaining.map((r) => (r.name || '').trim()).filter(Boolean)
      ),
    ];
    // Names are matched in the text only: `link` is often NULL, and in SQL
    // NOT (... OR link LIKE ...) is then NULL, which would keep every notice.
    return {
      organizationId,
      AND: [
        mentions(YOUTUBE_MENTION_PATTERNS),
        ...(names.length
          ? [
              {
                NOT: {
                  OR: names.map((name) => ({
                    content: { contains: name, mode: 'insensitive' as const },
                  })),
                },
              },
            ]
          : []),
      ],
    };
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
   * - `Notifications` quoting one of the channel's videos, and every
   *   notice about YouTube that does not name a remaining YouTube channel
   *   of the Workspace: removed.
   * - `Integration`: turned into a tombstone (see youtube.tombstone.ts).
   */
  async purgeIntegration(
    id: string,
    postIds: string[],
    notices: {
      organizationId: string;
      videoRefs: string[];
    } = {
      organizationId: '',
      videoRefs: [],
    }
  ) {
    const now = new Date();
    const channelNotices = notices.organizationId
      ? await this.channelNoticeFilter(id, notices.organizationId)
      : undefined;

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
      ...(channelNotices
        ? [this._prisma.notifications.deleteMany({ where: channelNotices })]
        : []),
      this._errors.model.errors.deleteMany({
        where: { postId: { in: postIds } },
      }),
      this._posts.model.post.updateMany({
        where: { integrationId: id },
        data: {
          releaseId: null,
          releaseURL: null,
          releaseRefreshedAt: null,
          error: null,
        },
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
          ...tombstoneIdentity(),
          metadataRefreshedAt: null,
          metadataWarnedAt: null,
          customName: null,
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
  async updateFromProbe(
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
        token: await this._encryptionService.encrypt(data.token),
        tokenExpiration: data.tokenExpiration,
        ...(data.refreshToken
          ? {
              refreshToken: await this._encryptionService.encrypt(
                data.refreshToken
              ),
            }
          : {}),
        ...(data.name ? { name: data.name } : {}),
        ...(data.picture ? { picture: data.picture } : {}),
        ...(data.profile ? { profile: data.profile } : {}),
        ...(data.name
          ? { metadataRefreshedAt: new Date(), metadataWarnedAt: null }
          : {}),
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
   * emailed deletion request.
   *
   * By email, only Workspaces where that person is an owner or admin are
   * included (the email matches any sign-in method): a team member cannot
   * delete the owner's channels by writing in. Each target lists the roles
   * the email holds in its Workspace, so the dry run shows who is asking.
   */
  async findRequestTargets(filter: {
    email?: string;
    organizationId?: string;
    integrationId?: string;
  }) {
    const byEmail = filter.email
      ? {
          user: { email: { equals: filter.email, mode: 'insensitive' as const } },
        }
      : undefined;

    const rows = await this._integration.model.integration.findMany({
      where: {
        providerIdentifier: YOUTUBE_PROVIDER,
        ...notTombstoned,
        ...(filter.integrationId ? { id: filter.integrationId } : {}),
        ...(filter.organizationId
          ? { organizationId: filter.organizationId }
          : {}),
        ...(byEmail
          ? {
              organization: {
                users: {
                  some: { ...byEmail, role: { in: [...DELETION_REQUEST_ROLES] } },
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
        ...(byEmail
          ? {
              organization: {
                select: { users: { where: byEmail, select: { role: true } } },
              },
            }
          : {}),
      },
    });

    return rows.map(({ organization, ...row }: any) => ({
      ...row,
      ...(byEmail
        ? { requesterRoles: (organization?.users || []).map((u: any) => u.role) }
        : {}),
    })) as {
      id: string;
      organizationId: string;
      name: string;
      deletedAt: Date | null;
      requesterRoles?: string[];
    }[];
  }

  /** The distinct YouTube video IDs stored on a channel's posts. */
  getStoredVideoIds(integrationId: string) {
    return this._posts.model.post
      .findMany({
        where: { integrationId, releaseId: { not: null } },
        select: { releaseId: true },
        distinct: ['releaseId'],
      })
      .then((rows) =>
        rows.map((r) => r.releaseId!).filter((id) => id.trim().length > 0)
      );
  }

  /** Records that YouTube confirmed these videos still exist. */
  markVideosRefreshed(integrationId: string, ids: string[]) {
    return this._posts.model.post.updateMany({
      where: { integrationId, releaseId: { in: ids } },
      data: { releaseRefreshedAt: new Date() },
    });
  }

  /**
   * Clears video IDs YouTube no longer knows (deleted videos), with their
   * URLs and the Workspace's notices quoting them, in one transaction.
   */
  async clearVideos(
    integrationId: string,
    organizationId: string,
    ids: string[]
  ) {
    const posts = await this._posts.model.post.findMany({
      where: { integrationId, releaseId: { in: ids } },
      select: { releaseURL: true },
    });
    const refs = [
      ...ids,
      ...posts.map((p) => p.releaseURL).filter((u): u is string => !!u),
    ];
    await this._transaction.model.$transaction([
      this._prisma.notifications.deleteMany({
        where: {
          organizationId,
          OR: refs.flatMap((ref) => [
            { content: { contains: ref } },
            { link: { contains: ref } },
          ]),
        },
      }),
      this._posts.model.post.updateMany({
        where: { integrationId, releaseId: { in: ids } },
        data: { releaseId: null, releaseURL: null, releaseRefreshedAt: null },
      }),
    ]);
  }

  /**
   * Clears YouTube video IDs not confirmed with YouTube since the cutoff
   * (never confirmed: counted from the post's last update). This is the
   * "delete" side of the 30-day rule, for channels that could not be
   * refreshed.
   */
  clearUnrefreshedVideos(cutoff: Date) {
    return this._posts.model.post.updateMany({
      where: {
        releaseId: { not: null },
        integration: { providerIdentifier: YOUTUBE_PROVIDER },
        OR: [
          { releaseRefreshedAt: { lt: cutoff } },
          { releaseRefreshedAt: null, updatedAt: { lt: cutoff } },
        ],
      },
      data: { releaseId: null, releaseURL: null, releaseRefreshedAt: null },
    });
  }

  /** True when another integration row still points at this image file. */
  async pictureUsedElsewhere(id: string, picture: string) {
    const count = await this._integration.model.integration.count({
      where: { id: { not: id }, picture },
    });
    return count > 0;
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
