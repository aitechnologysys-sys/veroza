import { PrismaRepository } from '@gitroom/nestjs-libraries/database/prisma/prisma.service';
import { Injectable } from '@nestjs/common';
import { createHash } from 'crypto';
import dayjs from 'dayjs';
import { Integration, Prisma } from '@prisma/client';
import { makeId } from '@gitroom/nestjs-libraries/services/make.is';
import { IntegrationTimeDto } from '@gitroom/nestjs-libraries/dtos/integrations/integration.time.dto';
import { UploadFactory } from '@gitroom/nestjs-libraries/upload/upload.factory';
import { PlugDto } from '@gitroom/nestjs-libraries/dtos/plugs/plug.dto';
import {
  YOUTUBE_PROVIDER,
  isYouTubeTombstone,
  tombstoneIdentity,
} from '@gitroom/nestjs-libraries/database/prisma/deletion/youtube.tombstone';
import {
  ENCRYPTED_PREFIX,
  EncryptionService,
  integrationEncryptedFields,
} from '@gitroom/nestjs-libraries/services/encryption.service';

@Injectable()
export class IntegrationRepository {
  private storage = UploadFactory.createStorage();
  constructor(
    private _integration: PrismaRepository<'integration'>,
    private _posts: PrismaRepository<'post'>,
    private _plugs: PrismaRepository<'plugs'>,
    private _exisingPlugData: PrismaRepository<'exisingPlugData'>,
    private _customers: PrismaRepository<'customer'>,
    private _mentions: PrismaRepository<'mentions'>,
    private _encryptionService: EncryptionService
  ) {}

  private async decryptTokens<T extends Partial<Integration>>(
    integration: T | null
  ) {
    return integration
      ? this._encryptionService.decryptReadable(
          integration,
          integrationEncryptedFields
        )
      : integration;
  }

  getMentions(platform: string, q: string) {
    return this._mentions.model.mentions.findMany({
      where: {
        platform,
        OR: [
          {
            name: {
              contains: q,
              mode: 'insensitive',
            },
          },
          {
            username: {
              contains: q,
              mode: 'insensitive',
            },
          },
        ],
      },
      orderBy: {
        name: 'asc',
      },
      take: 100,
      select: {
        name: true,
        username: true,
        image: true,
      },
    });
  }

  insertMentions(
    platform: string,
    mentions: { name: string; username: string; image: string }[]
  ) {
    if (mentions.length === 0) {
      return [] as any[];
    }
    return this._mentions.model.mentions.createMany({
      data: mentions.map((mention) => ({
        platform,
        name: mention.name,
        username: mention.username,
        image: mention.image,
      })),
      skipDuplicates: true,
    });
  }

  async checkPreviousConnections(org: string, id: string) {
    // Deleted accounts keep their integrations with an md5 hashed
    // rootInternalId, so match both the raw id and its hash to still catch
    // channels that were connected by a deleted account.
    const findIt = await this._integration.model.integration.findMany({
      where: {
        rootInternalId: {
          in: [id, createHash('md5').update(id).digest('hex')],
        },
      },
      select: {
        organizationId: true,
        id: true,
      },
    });

    if (findIt.some((f) => f.organizationId === org)) {
      return false;
    }

    return findIt.length > 0;
  }

  updateProviderSettings(org: string, id: string, settings: string) {
    return this._integration.model.integration.update({
      select: {
        id: true,
      },
      where: {
        id,
        organizationId: org,
      },
      data: {
        additionalSettings: settings,
      },
    });
  }

  updateCustomName(org: string, id: string, name: string) {
    return this._integration.model.integration.update({
      select: {
        id: true,
      },
      where: {
        id,
        organizationId: org,
      },
      data: {
        customName: name.trim() || null,
      },
    });
  }

  async setTimes(org: string, id: string, times: IntegrationTimeDto) {
    return this._integration.model.integration.update({
      select: {
        id: true,
      },
      where: {
        id,
        organizationId: org,
      },
      data: {
        postingTimes: JSON.stringify(times.time),
      },
    });
  }

  async getPlug(plugId: string) {
    const plug = await this._plugs.model.plugs.findFirst({
      where: {
        id: plugId,
      },
      include: {
        integration: true,
      },
    });

    return plug
      ? { ...plug, integration: await this.decryptTokens(plug.integration) }
      : plug;
  }

  async getPlugs(orgId: string, integrationId: string) {
    return this._plugs.model.plugs.findMany({
      where: {
        integrationId,
        organizationId: orgId,
        activated: true,
      },
      include: {
        integration: {
          select: {
            id: true,
            providerIdentifier: true,
          },
        },
      },
    });
  }

  async updateIntegration(id: string, params: Partial<Integration>) {
    // YouTube keeps Google's image URL rather than a copy in our storage (see
    // IntegrationService.createOrUpdateIntegration).
    const keepRemotePicture =
      (
        await this._integration.model.integration.findUnique({
          where: { id },
          select: { providerIdentifier: true },
        })
      )?.providerIdentifier === 'youtube';

    if (
      !keepRemotePicture &&
      params.picture &&
      (params.picture.indexOf(process.env.CLOUDFLARE_BUCKET_URL!) === -1 ||
        params.picture.indexOf(process.env.FRONTEND_URL!) === -1)
    ) {
      params.picture = await this.storage.uploadSimple(params.picture);
    }

    const existing = await this._integration.model.integration.findUnique({
      where: {
        organizationId_internalId: {
          organizationId: params.organizationId!,
          internalId: params.internalId,
        },
      },
    });

    // The page was picked through a fresh login: the row that keeps living
    // must also take that login's identity and refresh token, otherwise the
    // next refresh runs as the old identity and cannot find the page.
    const fresh = existing
      ? await this._integration.model.integration.findUnique({
          where: { id },
          select: {
            rootInternalId: true,
            refreshToken: true,
            tokenExpiration: true,
          },
        })
      : null;

    if (existing) {
      await this._posts.model.post.updateMany({
        where: {
          integrationId: id,
        },
        data: {
          deletedAt: new Date(),
        },
      });

      await this._integration.model.integration.update({
        where: {
          id,
        },
        // The live row takes this login's tokens (below). Leaving them here
        // too would let a later cleanup of this row revoke them, and with
        // them the live channel's access.
        data: {
          internalId: `deleted_${params.internalId}_${makeId(10)}`,
          deletedAt: new Date(),
          token: '',
          refreshToken: null,
          tokenExpiration: null,
          customInstanceDetails: null,
        },
      });
    }

    return this._integration.model.integration.update({
      select: {
        id: true,
      },
      where: {
        ...(existing ? { id: existing.id } : { id }),
      },
      data: {
        ...(await this._encryptionService.encryptFields(
          params,
          integrationEncryptedFields
        )),
        ...(fresh?.rootInternalId
          ? { rootInternalId: fresh.rootInternalId }
          : {}),
        // copied the way it is stored
        ...(fresh?.refreshToken ? { refreshToken: fresh.refreshToken } : {}),
        ...(fresh?.tokenExpiration
          ? { tokenExpiration: fresh.tokenExpiration }
          : {}),
        disabled: false,
        deletedAt: null,
        refreshNeeded: false,
        refreshNeededAt: null,
      },
    });
  }

  async disconnectChannel(org: string, id: string) {
    // Start the reconnect clock only once, so a channel that keeps failing
    // does not push its own purge date back on every attempt.
    await this._integration.model.integration.updateMany({
      where: {
        id,
        organizationId: org,
        refreshNeededAt: null,
      },
      data: {
        refreshNeededAt: new Date(),
      },
    });

    return this._integration.model.integration.update({
      select: {
        id: true,
      },
      where: {
        id,
        organizationId: org,
      },
      data: {
        refreshNeeded: true,
      },
    });
  }

  async getIntegrationByInternalId(org: string, internalId: string) {
    return this.decryptTokens(
      await this._integration.model.integration.findFirst({
        where: {
          organizationId: org,
          internalId,
          deletedAt: null,
        },
      })
    );
  }

  // Moves a channel to another provider in place (MIGRATE_PROVIDERS): only the
  // provider and the app-scoped ids change, so the integration id - and with it
  // scheduled posts, settings and customers - survives the migration. The
  // follow-up createOrUpdateIntegration upsert matches the new internalId and
  // stores the fresh tokens.
  async migrateIntegration(
    org: string,
    id: string,
    internalId: string,
    providerIdentifier: string,
    rootInternalId: string
  ) {
    // A soft-deleted channel can still hold the target internalId
    // (deleteChannel keeps it): rename it out of the way like updateIntegration
    // does, otherwise the organizationId_internalId unique constraint rejects
    // the migration. Live channels are rejected by the service before this.
    const existing = await this._integration.model.integration.findUnique({
      where: {
        organizationId_internalId: {
          organizationId: org,
          internalId,
        },
      },
    });

    if (existing && existing.deletedAt) {
      await this._integration.model.integration.update({
        where: {
          id: existing.id,
        },
        data: {
          internalId: `deleted_${internalId}_${makeId(10)}`,
        },
      });
    }

    return this._integration.model.integration.update({
      select: {
        id: true,
      },
      where: {
        id,
        organizationId: org,
      },
      data: {
        internalId,
        providerIdentifier,
        rootInternalId,
      },
    });
  }

  async createOrUpdateIntegration(
    additionalSettings:
      | {
          title: string;
          description: string;
          type: 'checkbox' | 'text' | 'textarea';
          value: any;
          regex?: string;
        }[]
      | undefined,
    oneTimeToken: boolean,
    org: string,
    name: string,
    picture: string | undefined,
    type: 'article' | 'social',
    internalId: string,
    provider: string,
    token: string,
    refreshToken = '',
    expiresIn = 999999999,
    username?: string,
    isBetweenSteps = false,
    refresh?: string,
    timezone?: number,
    customInstanceDetails?: string
  ) {
    token = await this._encryptionService.encrypt(token);
    refreshToken = await this._encryptionService.encrypt(refreshToken);
    const postTimes = timezone
      ? {
          postingTimes: JSON.stringify([
            { time: 560 - timezone },
            { time: 850 - timezone },
            { time: 1140 - timezone },
          ]),
        }
      : {};
    const upsert = await this._integration.model.integration.upsert({
      where: {
        organizationId_internalId: {
          internalId,
          organizationId: org,
        },
      },
      create: {
        type: type as any,
        name,
        providerIdentifier: provider,
        token,
        profile: username,
        ...(picture ? { picture } : {}),
        inBetweenSteps: isBetweenSteps,
        refreshToken,
        ...(expiresIn
          ? { tokenExpiration: new Date(Date.now() + expiresIn * 1000) }
          : {}),
        internalId,
        ...postTimes,
        organizationId: org,
        refreshNeeded: false,
        rootInternalId: internalId,
        ...(customInstanceDetails ? { customInstanceDetails } : {}),
        additionalSettings: additionalSettings
          ? JSON.stringify(additionalSettings)
          : '[]',
      },
      update: {
        ...(additionalSettings
          ? { additionalSettings: JSON.stringify(additionalSettings) }
          : {}),
        ...(customInstanceDetails ? { customInstanceDetails } : {}),
        type: type as any,
        // Always persist the caller's computed value. Callers pass
        // `refresh ? false : provider.isBetweenSteps`, so a reconnect clears
        // the flag and a first-time connect sets it. Skipping the write on a
        // reconnect used to leave a row that was already mid-page-selection
        // stuck at true, so the picker reappeared after a successful reconnect.
        inBetweenSteps: isBetweenSteps,
        ...(picture ? { picture } : {}),
        profile: username,
        providerIdentifier: provider,
        token,
        // never wipe a stored refresh token with an empty one
        ...(refreshToken ? { refreshToken } : {}),
        ...(expiresIn
          ? { tokenExpiration: new Date(Date.now() + expiresIn * 1000) }
          : {}),
        internalId,
        organizationId: org,
        deletedAt: null,
        refreshNeeded: false,
        refreshNeededAt: null,
      },
    });

    if (oneTimeToken) {
      const rootId =
        (
          await this._integration.model.integration.findFirst({
            where: {
              organizationId: org,
              internalId: internalId,
            },
          })
        )?.rootInternalId || internalId;

      await this._integration.model.integration.updateMany({
        where: {
          id: {
            not: upsert.id,
          },
          rootInternalId: rootId,
          deletedAt: null,
        },
        data: {
          token,
          refreshToken,
          refreshNeeded: false,
          refreshNeededAt: null,
          ...(expiresIn
            ? { tokenExpiration: new Date(Date.now() + expiresIn * 1000) }
            : {}),
        },
      });
    }

    return this.decryptTokens(upsert);
  }

  async needsToBeRefreshed() {
    const integrations = await this._integration.model.integration.findMany({
      where: {
        tokenExpiration: {
          lte: dayjs().add(1, 'day').toDate(),
        },
        inBetweenSteps: false,
        deletedAt: null,
        refreshNeeded: false,
      },
    });

    return Promise.all(integrations.map((p) => this.decryptTokens(p)));
  }

  async setBetweenRefreshSteps(id: string) {
    return this._integration.model.integration.update({
      select: {
        id: true,
      },
      where: {
        id,
      },
      data: {
        inBetweenSteps: true,
      },
    });
  }
  // Only the attempt that flips the flag reports it, so parallel failed
  // refreshes of an already flagged channel do not notify again
  async refreshNeeded(org: string, id: string) {
    const { count } = await this._integration.model.integration.updateMany({
      where: {
        id,
        organizationId: org,
        refreshNeeded: false,
      },
      data: {
        refreshNeeded: true,
        refreshNeededAt: new Date(),
      },
    });

    return count === 1;
  }

  updateNameAndUrl(id: string, name: string, url: string) {
    return this._integration.model.integration.update({
      select: {
        id: true,
      },
      where: {
        id,
      },
      data: {
        ...(name ? { name } : {}),
        ...(url ? { picture: url } : {}),
      },
    });
  }

  async getIntegrationById(org: string, id: string) {
    return this.decryptTokens(
      await this._integration.model.integration.findFirst({
        where: {
          organizationId: org,
          id,
        },
      })
    );
  }

  async getIntegrationForOrder(
    id: string,
    order: string,
    user: string,
    org: string
  ) {
    const integration = await this._posts.model.post.findFirst({
      where: {
        integrationId: id,
        submittedForOrder: {
          id: order,
          messageGroup: {
            OR: [
              { sellerId: user },
              { buyerId: user },
              { buyerOrganizationId: org },
            ],
          },
        },
      },
      select: {
        integration: {
          select: {
            id: true,
            name: true,
            picture: true,
            inBetweenSteps: true,
            providerIdentifier: true,
          },
        },
      },
    });

    return integration?.integration;
  }

  async updateOnCustomerName(org: string, id: string, name: string) {
    const customer = !name
      ? undefined
      : (await this._customers.model.customer.findFirst({
          where: {
            orgId: org,
            name,
          },
        })) ||
        (await this._customers.model.customer.create({
          data: {
            name,
            orgId: org,
          },
        }));

    return this._integration.model.integration.update({
      select: {
        id: true,
      },
      where: {
        id,
        organizationId: org,
      },
      data: {
        customer: !customer
          ? { disconnect: true }
          : {
              connect: {
                id: customer.id,
              },
            },
      },
    });
  }

  updateIntegrationGroup(org: string, id: string, group: string) {
    return this._integration.model.integration.update({
      select: {
        id: true,
      },
      where: {
        id,
        organizationId: org,
      },
      data: !group
        ? {
            customer: {
              disconnect: true,
            },
          }
        : {
            customer: {
              connect: {
                id: group,
              },
            },
          },
    });
  }

  getCustomerByName(orgId: string, name: string) {
    return this._customers.model.customer.findFirst({
      where: {
        orgId,
        name,
        deletedAt: null,
      },
    });
  }

  updateCustomerName(orgId: string, id: string, name: string) {
    return this._customers.model.customer.update({
      where: {
        id,
        orgId,
      },
      data: {
        name,
      },
    });
  }

  customers(orgId: string) {
    return this._customers.model.customer.findMany({
      where: {
        orgId,
        deletedAt: null,
      },
    });
  }

  // Without the tokens: nothing that lists the channels uses them, and a list
  // that never decrypts can never fail on a token (it is also read while a
  // payment webhook changes a subscription)
  getIntegrationsList(org: string) {
    return this._integration.model.integration.findMany({
      where: {
        organizationId: org,
        deletedAt: null,
      },
      omit: {
        token: true,
        refreshToken: true,
      },
      include: {
        customer: true,
      },
    });
  }

  private async latestPostsFor(
    org: string,
    state: 'PUBLISHED' | 'ERROR',
    field: 'publishDate' | 'updatedAt',
    options: { topLevelOnly: boolean; includeDeleted: boolean },
    groups: { integrationId: string; date: Date | null }[]
  ) {
    const matches = groups.filter((group) => group.date);

    if (!matches.length) {
      return [];
    }

    return this._posts.model.post.findMany({
      where: {
        organizationId: org,
        state,
        ...(options.includeDeleted ? {} : { deletedAt: null }),
        ...(options.topLevelOnly ? { parentPostId: null } : {}),
        OR: matches.map(
          (group) =>
            ({
              integrationId: group.integrationId,
              [field]: group.date,
            } as Prisma.PostWhereInput)
        ),
      },
      orderBy: {
        id: 'asc',
      },
      select: {
        id: true,
        integrationId: true,
        publishDate: true,
        updatedAt: true,
        releaseURL: true,
        error: true,
      },
    });
  }

  private firstPerIntegration<T extends { integrationId: string }>(posts: T[]) {
    const byIntegration = new Map<string, T>();

    for (const post of posts) {
      if (!byIntegration.has(post.integrationId)) {
        byIntegration.set(post.integrationId, post);
      }
    }

    return byIntegration;
  }

  async getChannelHealth(org: string, includeDeleted = false) {
    const [integrations, lastPublished, lastErrored] = await Promise.all([
      this._integration.model.integration.findMany({
        where: {
          organizationId: org,
        },
        orderBy: {
          createdAt: 'asc',
        },
        select: {
          id: true,
          internalId: true,
          name: true,
          providerIdentifier: true,
          type: true,
          disabled: true,
          refreshNeeded: true,
          inBetweenSteps: true,
          tokenExpiration: true,
          deletedAt: true,
          createdAt: true,
          updatedAt: true,
          customer: {
            select: {
              id: true,
              name: true,
            },
          },
        },
      }),
      this._posts.model.post.groupBy({
        by: ['integrationId'],
        where: {
          organizationId: org,
          state: 'PUBLISHED',
          ...(includeDeleted ? {} : { deletedAt: null }),
          parentPostId: null,
        },
        _max: { publishDate: true },
      }),
      this._posts.model.post.groupBy({
        by: ['integrationId'],
        where: {
          organizationId: org,
          state: 'ERROR',
          ...(includeDeleted ? {} : { deletedAt: null }),
        },
        _max: { updatedAt: true },
      }),
    ]);

    const [publishedPosts, erroredPosts] = await Promise.all([
      this.latestPostsFor(
        org,
        'PUBLISHED',
        'publishDate',
        { topLevelOnly: true, includeDeleted },
        lastPublished.map((group) => ({
          integrationId: group.integrationId,
          date: group._max.publishDate,
        }))
      ),
      this.latestPostsFor(
        org,
        'ERROR',
        'updatedAt',
        { topLevelOnly: false, includeDeleted },
        lastErrored.map((group) => ({
          integrationId: group.integrationId,
          date: group._max.updatedAt,
        }))
      ),
    ]);

    const publishedByIntegration = this.firstPerIntegration(publishedPosts);
    const erroredByIntegration = this.firstPerIntegration(erroredPosts);

    return integrations.map((integration) => {
      const published = publishedByIntegration.get(integration.id);
      const errored = erroredByIntegration.get(integration.id);

      return {
        ...integration,
        lastPublishedAt: published?.publishDate || null,
        lastPublishedPostId: published?.id || null,
        lastPublishedUrl: published?.releaseURL || null,
        lastErrorAt: errored?.updatedAt || null,
        lastErrorPostId: errored?.id || null,
        lastError: errored?.error || null,
      };
    });
  }

  async disableChannel(org: string, id: string) {
    await this._integration.model.integration.update({
      where: {
        id,
        organizationId: org,
      },
      data: {
        disabled: true,
      },
    });
  }

  async enableChannel(org: string, id: string) {
    await this._integration.model.integration.update({
      where: {
        id,
        organizationId: org,
      },
      data: {
        disabled: false,
      },
    });
  }

  getPostsForChannel(org: string, id: string) {
    return this._posts.model.post.groupBy({
      by: ['group'],
      where: {
        organizationId: org,
        integrationId: id,
        deletedAt: null,
      },
    });
  }

  /**
   * Erases the stored authorization for an integration.
   *
   * `token` is non-nullable in the schema, so it is blanked rather than
   * unset; `refreshToken`, `tokenExpiration` and `customInstanceDetails` (the
   * password or key typed by the user) are nulled outright. After this the
   * row retains only non-credential metadata — enough to show a disconnected
   * channel in the interface, nothing that can reach the platform.
   */
  clearIntegrationCredentials(org: string, id: string) {
    return this._integration.model.integration.update({
      where: {
        id,
        organizationId: org,
      },
      data: {
        token: '',
        refreshToken: null,
        tokenExpiration: null,
        customInstanceDetails: null,
        refreshNeeded: false,
        refreshNeededAt: null,
        inBetweenSteps: false,
      },
    });
  }

  /**
   * Retires a channel and erases its credentials in one write.
   *
   * The credential erase is part of the same update as `deletedAt` so a
   * disconnect can never half-apply and leave a live token behind on a
   * channel the user believes is gone.
   */
  deleteChannel(org: string, id: string) {
    return this._integration.model.integration.update({
      select: {
        id: true,
      },
      where: {
        id,
        organizationId: org,
      },
      data: {
        deletedAt: new Date(),
        token: '',
        refreshToken: null,
        tokenExpiration: null,
        customInstanceDetails: null,
        refreshNeeded: false,
        refreshNeededAt: null,
        inBetweenSteps: false,
      },
    });
  }

  async deleteIntegrationsForAccount(org: string) {
    const hash = (value: string) =>
      createHash('md5').update(value).digest('hex');

    await this._posts.model.post.updateMany({
      where: {
        organizationId: org,
        deletedAt: null,
      },
      data: {
        deletedAt: new Date(),
      },
    });

    const integrations = await this._integration.model.integration.findMany({
      where: {
        organizationId: org,
      },
    });

    // md5 is deterministic, so a hashed rootInternalId can still be matched
    // by checkPreviousConnections when the same channel is connected again
    // from a new account.
    for (const integration of integrations) {
      // YouTube rows are never hashed: a hash of a channel ID or title is
      // still YouTube-derived data. YouTubeDataDeletionService tombstones them
      // before this runs; one it could not reach only gets deletedAt here, so
      // the daily purge picks it up. A tombstone is left exactly as it is.
      if (integration.providerIdentifier === YOUTUBE_PROVIDER) {
        if (!integration.deletedAt && !isYouTubeTombstone(integration)) {
          await this._integration.model.integration.update({
            where: { id: integration.id },
            data: { deletedAt: new Date() },
          });
        }
        continue;
      }

      await this._integration.model.integration.update({
        where: {
          id: integration.id,
        },
        data: {
          name: hash(integration.name),
          internalId: hash(integration.internalId),
          rootInternalId: integration.rootInternalId
            ? hash(integration.rootInternalId)
            : null,
          token: hash(integration.token),
          refreshToken: integration.refreshToken
            ? hash(integration.refreshToken)
            : null,
          profile: integration.profile ? hash(integration.profile) : null,
          customInstanceDetails: integration.customInstanceDetails
            ? hash(integration.customInstanceDetails)
            : null,
          picture: null,
          deletedAt: integration.deletedAt || new Date(),
        },
      });
    }
  }

  async checkForDeletedOnceAndUpdate(org: string, page: string) {
    return this._integration.model.integration.updateMany({
      where: {
        organizationId: org,
        internalId: page,
        deletedAt: {
          not: null,
        },
      },
      data: {
        internalId: makeId(10),
      },
    });
  }

  async disableIntegrations(org: string, totalChannels: number) {
    const getChannels = await this._integration.model.integration.findMany({
      where: {
        organizationId: org,
        disabled: false,
        deletedAt: null,
      },
      take: totalChannels,
      select: {
        id: true,
      },
    });

    for (const channel of getChannels) {
      await this._integration.model.integration.update({
        where: {
          id: channel.id,
        },
        data: {
          disabled: true,
        },
      });
    }
  }

  enableAllIntegrations(org: string) {
    return this._integration.model.integration.updateMany({
      where: {
        organizationId: org,
        disabled: true,
        deletedAt: null,
      },
      data: {
        disabled: false,
      },
    });
  }

  getPlugsByIntegrationId(org: string, id: string) {
    return this._plugs.model.plugs.findMany({
      where: {
        organizationId: org,
        integrationId: id,
      },
    });
  }

  createOrUpdatePlug(org: string, integrationId: string, body: PlugDto) {
    return this._plugs.model.plugs.upsert({
      where: {
        organizationId: org,
        plugFunction_integrationId: {
          integrationId,
          plugFunction: body.func,
        },
      },
      create: {
        integrationId,
        organizationId: org,
        plugFunction: body.func,
        data: JSON.stringify(body.fields),
        activated: true,
      },
      update: {
        data: JSON.stringify(body.fields),
      },
      select: {
        activated: true,
      },
    });
  }

  changePlugActivation(orgId: string, plugId: string, status: boolean) {
    return this._plugs.model.plugs.update({
      where: {
        organizationId: orgId,
        id: plugId,
      },
      data: {
        activated: !!status,
      },
    });
  }

  async loadExisingData(
    methodName: string,
    integrationId: string,
    id: string[]
  ) {
    return this._exisingPlugData.model.exisingPlugData.findMany({
      where: {
        integrationId,
        methodName,
        value: {
          in: id,
        },
      },
    });
  }

  async saveExisingData(
    methodName: string,
    integrationId: string,
    value: string[]
  ) {
    return this._exisingPlugData.model.exisingPlugData.createMany({
      data: value.map((p) => ({
        integrationId,
        methodName,
        value: p,
      })),
    });
  }

  // A page of the channels that still have a token stored plain, for the
  // workflow that encrypts the tokens that were stored before the encryption
  getPlainTokens(afterId?: string) {
    return this._integration.model.integration.findMany({
      where: {
        ...(afterId ? { id: { gt: afterId } } : {}),
        OR: [
          {
            AND: [
              { token: { not: '' } },
              { token: { not: { startsWith: ENCRYPTED_PREFIX } } },
            ],
          },
          {
            AND: [
              { refreshToken: { not: '' } },
              { refreshToken: { not: { startsWith: ENCRYPTED_PREFIX } } },
            ],
          },
        ],
      },
      orderBy: {
        id: 'asc',
      },
      take: 500,
      select: {
        id: true,
        token: true,
        refreshToken: true,
        updatedAt: true,
      },
    });
  }

  // Stores the plain tokens of a channel encrypted. They are only stored when
  // they are still the tokens that were read, so a refresh that ran in between
  // is never overwritten, and the update date of the channel is kept.
  async encryptStoredTokens(
    integration: Pick<
      Integration,
      'id' | 'token' | 'refreshToken' | 'updatedAt'
    >
  ) {
    // one of the two can already be encrypted
    const encrypt = async (value: string | null) =>
      !value || this._encryptionService.isEncrypted(value)
        ? value
        : this._encryptionService.encrypt(value);

    const token = (await encrypt(integration.token))!;
    const refreshToken = await encrypt(integration.refreshToken);

    const { count } = await this._integration.model.integration.updateMany({
      where: {
        id: integration.id,
        token: integration.token,
        refreshToken: integration.refreshToken,
      },
      data: {
        token,
        refreshToken,
        updatedAt: integration.updatedAt,
      },
    });

    return count === 1;
  }

  async getPostingTimes(orgId: string, integrationsId?: string) {
    return this._integration.model.integration.findMany({
      where: {
        ...(integrationsId ? { id: integrationsId } : {}),
        organizationId: orgId,
        disabled: false,
        deletedAt: null,
      },
      select: {
        postingTimes: true,
      },
    });
  }

  /**
   * Integrations belonging to one Meta identity, scoped to the providers that
   * share the app the callback was signed with.
   *
   * `rootInternalId` is the ID returned by the provider's `authenticate()` —
   * the Meta *user* ID. For `facebook` and `instagram` the page-selection step
   * overwrites `internalId` with the Page / IG account ID but leaves
   * `rootInternalId` alone, so this is the only column that still holds the
   * identity Meta signs its callbacks with.
   *
   * Rows created before `rootInternalId` existed have it null and will not
   * match; that is deliberate, since deleting on a guess is worse than
   * reporting the request as unmatched.
   */
  async findMetaIntegrationsByUserId(providers: string[], metaUserId: string) {
    if (!providers.length || !metaUserId) {
      return [];
    }

    const rows = await this._integration.model.integration.findMany({
      where: {
        providerIdentifier: { in: providers },
        rootInternalId: metaUserId,
      },
      select: {
        id: true,
        organizationId: true,
        providerIdentifier: true,
        // Needed to attempt upstream revocation before the scrub clears it.
        token: true,
      },
    });

    return Promise.all(rows.map((row) => this.decryptTokens(row)));
  }

  /**
   * Fetch integrations by explicit IDs, for the retry path of a Meta deletion.
   * Already-scrubbed rows are included on purpose: the retry still has to
   * finish their cache cleanup.
   */
  async findMetaIntegrationsByIds(ids: string[]) {
    if (!ids.length) {
      return [];
    }

    const rows = await this._integration.model.integration.findMany({
      where: { id: { in: ids } },
      select: {
        id: true,
        organizationId: true,
        providerIdentifier: true,
        token: true,
      },
    });

    return Promise.all(rows.map((row) => this.decryptTokens(row)));
  }

  /**
   * Post IDs for one integration, used to build the cached-analytics keys.
   * posts.service.ts caches per post (`integration:{org}:{postId}:{date}`),
   * so the integration ID alone does not reach them.
   */
  async getPostIdsForIntegration(integrationId: string) {
    const posts = await this._posts.model.post.findMany({
      where: { integrationId },
      select: { id: true },
    });

    return posts.map((p: { id: string }) => p.id);
  }

  /**
   * Remove the Meta-derived data held against one integration.
   *
   * Scope is deliberately narrow. Credentials and anything Meta gave us about
   * the account go; the customer's own post content stays, because they
   * authored it inside Postaryx and it is not Meta's to delete. Only the
   * publish receipts tying a post to Meta (`releaseId`, `releaseURL`) are
   * cleared.
   *
   * `OrderItems` and `Media` are untouched: the first is a financial record,
   * the second is org-scoped and shared with other integrations.
   */
  async scrubMetaIntegration(id: string) {
    await this._posts.model.post.updateMany({
      where: { integrationId: id },
      data: { releaseId: null, releaseURL: null },
    });

    await this._integration.model.integration.update({
      where: { id },
      // Credentials, Meta identifiers and cached profile data, with the same
      // placeholders as a YouTube tombstone (one update, so a failure cannot
      // leave the credentials live).
      data: {
        ...tombstoneIdentity(),
        deletedAt: new Date(),
      },
    });
  }
}
