/**
 * Encrypted social tokens against a real Postgres: what is stored, what the
 * platform receives, and what Temporal keeps.
 * Skipped unless DB_E2E_DATABASE_URL points at a throwaway database with the
 * schema pushed (CI does this).
 */
import 'reflect-metadata';

const stub = (name: string) => ({ [name]: class {} });
jest.mock('@gitroom/nestjs-libraries/upload/upload.factory', () => ({
  UploadFactory: { createStorage: () => ({}) },
}));
jest.mock('@gitroom/nestjs-libraries/redis/redis.service', () => ({
  ioRedis: { get: jest.fn(async () => null), set: jest.fn(async () => 'OK') },
}));
jest.mock('@gitroom/nestjs-libraries/database/prisma/posts/posts.service', () => stub('PostsService'));
jest.mock('@gitroom/nestjs-libraries/database/prisma/notifications/notification.service', () => stub('NotificationService'));
jest.mock('@gitroom/nestjs-libraries/database/prisma/autopost/autopost.repository', () => stub('AutopostRepository'));
jest.mock('@gitroom/nestjs-libraries/integrations/integration.manager', () => stub('IntegrationManager'));
jest.mock('@gitroom/nestjs-libraries/database/prisma/webhooks/webhooks.service', () => stub('WebhooksService'));
jest.mock('@gitroom/nestjs-libraries/database/prisma/subscriptions/subscription.service', () => stub('SubscriptionService'));

import { randomBytes, randomUUID } from 'crypto';
import { PrismaClient } from '@prisma/client';
import { YouTubeDataRepository } from '@gitroom/nestjs-libraries/database/prisma/deletion/youtube.data.repository';
import { IntegrationRepository } from '@gitroom/nestjs-libraries/database/prisma/integrations/integration.repository';
import { IntegrationService } from '@gitroom/nestjs-libraries/database/prisma/integrations/integration.service';
import { PostsRepository } from '@gitroom/nestjs-libraries/database/prisma/posts/posts.repository';
import { RefreshIntegrationService } from '@gitroom/nestjs-libraries/integrations/refresh.integration.service';
import {
  checkStoredTokens,
  decryptStoredTokens,
  runStoredTokens,
} from '@gitroom/nestjs-libraries/encryption/stored.tokens';
import { EncryptionService } from '@gitroom/nestjs-libraries/services/encryption.service';
import { IntegrationsActivity } from '@gitroom/orchestrator/activities/integrations.activity';
import { PostActivity } from '@gitroom/orchestrator/activities/post.activity';

const DATABASE_URL = process.env.DB_E2E_DATABASE_URL;
const describeDb = DATABASE_URL ? describe : describe.skip;
const KEY = randomBytes(32).toString('base64');

describeDb('stored social tokens (real Postgres)', () => {
  let prisma: PrismaClient;
  let repository: IntegrationRepository;
  let org: string;
  const savedUrl = process.env.DATABASE_URL;

  let encryption: EncryptionService;

  const settings = (mode: 'off' | 'on' | 'read only', key = KEY) => {
    delete process.env.ENCRYPTION_PROVIDER;
    delete process.env.ENCRYPTION_KEY;
    delete process.env.ENCRYPTION_READ_ONLY;
    if (mode !== 'off') {
      process.env.ENCRYPTION_PROVIDER = 'local';
      process.env.ENCRYPTION_KEY = key;
    }
    if (mode === 'read only') process.env.ENCRYPTION_READ_ONLY = 'true';
    encryption = new EncryptionService();
    const wrap = { model: prisma } as any;
    repository = new IntegrationRepository(wrap, wrap, wrap, wrap, wrap, wrap, encryption);
  };
  const isSealed = (value: string | null) => !!value && encryption.isEncrypted(value);
  const connect = (internalId: string, token: string, refreshToken = '') =>
    repository.createOrUpdateIntegration(
      undefined, false, org, 'Channel', undefined, 'social', internalId, 'fake', token, refreshToken, 3600
    );
  const row = (id: string) => prisma.integration.findUniqueOrThrow({ where: { id } });
  const raw = (over: Record<string, any>) =>
    prisma.integration.create({
      data: {
        organizationId: org,
        internalId: randomUUID(),
        name: 'Channel',
        providerIdentifier: 'fake',
        type: 'social',
        token: '',
        ...over,
      },
    });
  const post = { id: 'p1', content: 'hello', settings: '{}', image: '[]', state: 'QUEUE' } as any;

  // Other suites share this database: only touch this Workspace's rows.
  const scope = (client: PrismaClient) =>
    client.$extends({
      query: {
        integration: {
          findMany: ({ args, query }) =>
            query({ ...args, where: { AND: [args.where ?? {}, { organizationId: org }] } }),
        },
      },
    }) as unknown as PrismaClient;

  const services = () => {
    const platform = {
      identifier: 'fake',
      editor: 'normal',
      postPending: jest.fn(async (..._args: any[]) => [{ id: 'p1', status: 'pending' }]),
      comment: jest.fn(async (..._args: any[]) => [{ id: 'p1', postId: 'r1' }]),
      checkPostStatus: jest.fn(async (..._args: any[]) => ({ status: 'done' })),
      finalizePost: jest.fn(async (..._args: any[]) => ({ status: 'done' })),
      analytics: jest.fn(async (..._args: any[]) => [{ label: 'Views', data: [] }]),
      revokeToken: jest.fn(async (_token: string) => undefined),
      refreshToken: jest.fn(async (_token: string) => ({
        id: '1',
        name: 'Channel',
        username: 'c',
        picture: '',
        accessToken: 'access-2',
        refreshToken: 'refresh-2',
        expiresIn: 3600,
      })),
    };
    const manager = { getSocialIntegration: () => platform } as any;
    const none = {} as any;
    let refresh: RefreshIntegrationService;
    const integrations = new IntegrationService(
      repository,
      none,
      manager,
      none,
      { refresh: (i: any) => refresh.refresh(i) } as any,
      none,
      none,
      encryption
    );
    refresh = new RefreshIntegrationService(manager, integrations, none);
    const posts = {
      updateTags: async (_org: string, p: any[]) => p,
      updateMedia: async (): Promise<any[]> => [],
      waitsForClient: async () => false,
    } as any;
    const activity = new PostActivity(posts, none, manager, integrations, refresh, none, none, none);
    const channels = new IntegrationsActivity(integrations, refresh);
    return { platform, integrations, activity, channels, posts };
  };

  beforeAll(() => {
    process.env.DATABASE_URL = DATABASE_URL;
    prisma = new PrismaClient({ datasources: { db: { url: DATABASE_URL } } });
    jest.spyOn(console, 'log').mockImplementation(() => undefined);
  });
  beforeEach(async () => {
    settings('on');
    // Local settings can turn billing on.
    delete process.env.BILLING_ENABLED;
    org =(await prisma.organization.create({ data: { name: `e2e-tokens-${randomUUID()}` } })).id;
  });
  afterEach(async () => {
    await prisma.plugs.deleteMany({ where: { organizationId: org } });
    await prisma.post.deleteMany({ where: { organizationId: org } });
    await prisma.integration.deleteMany({ where: { organizationId: org } });
    await prisma.organization.delete({ where: { id: org } });
  });
  afterAll(async () => {
    settings('off');
    jest.restoreAllMocks();
    if (savedUrl === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = savedUrl;
    await prisma.$disconnect();
  });

  it('without a provider, a channel is stored exactly as before', async () => {
    settings('off');
    const { id } = await connect('a', 'access-1', 'refresh-1');
    expect(await row(id)).toMatchObject({ token: 'access-1', refreshToken: 'refresh-1' });
  });

  it('stores a connected channel encrypted, on connect and on reconnect', async () => {
    const { id } = await connect('a', 'access-1', 'refresh-1');
    const first = await row(id);
    expect([first.token, first.refreshToken].every((value) => isSealed(value))).toBe(true);

    await connect('a', 'access-2');
    const second = await row(id);
    expect(await encryption.decrypt(second.token)).toBe('access-2');
    // A refresh without a new refresh token keeps the stored one.
    expect(await encryption.decrypt(second.refreshToken)).toBe('refresh-1');
  });

  it('hands the workflow only encrypted tokens, and publishes with the real one', async () => {
    const { id } = await connect('a', 'access-1', 'refresh-1');
    const { platform, activity, channels, posts } = services();
    posts.getPostsRecursively = async () => [
      { ...post, publishDate: new Date(), integration: await repository.getIntegrationById(org, id) },
    ];

    const [listed] = await activity.getPostsList(org, 'p1');
    const given = [
      listed.integration,
      await activity.getIntegrationById(org, id),
      await channels.getIntegrationsById(id, org),
    ];
    expect(JSON.stringify([listed, given])).not.toMatch(/access-1|refresh-1/);

    for (const channel of given) {
      await activity.postSocialPending(channel, [post]);
      const args = platform.postPending.mock.lastCall!;
      expect(args[1]).toBe('access-1');
      expect(args[3]).toMatchObject({ id, token: 'access-1', refreshToken: 'refresh-1' });
    }
  });

  it('comments, checks and finishes a post with the real token', async () => {
    const { id } = await connect('a', 'access-1');
    const { platform, activity } = services();
    const channel = await activity.getIntegrationById(org, id);
    await activity.postComment('page', undefined, channel, [post]);
    await activity.checkPostStatus(channel, {});
    await activity.finalizePost(channel, {});
    expect(platform.comment.mock.lastCall![3]).toBe('access-1');
    expect(platform.checkPostStatus.mock.lastCall![0]).toBe('access-1');
    expect(platform.finalizePost.mock.lastCall![0]).toBe('access-1');
  });

  it('publishes a job that started before the release with a plain token', async () => {
    const { id } = await connect('a', 'access-1');
    const { platform, activity } = services();
    await activity.postSocialPending({ ...(await row(id)), token: 'old-plain' }, [post]);
    expect(platform.postPending.mock.calls[0][1]).toBe('old-plain');
  });

  it.each(['refreshToken', 'refreshTokenWithCause'] as const)(
    '%s uses the real refresh token, stores the new ones and returns them encrypted',
    async (method) => {
      const { id } = await connect('a', 'access-1', 'refresh-1');
      const { platform, activity } = services();

      const result: any = await activity[method](await activity.getIntegrationById(org, id), 'cause');

      expect(platform.refreshToken).toHaveBeenCalledWith('refresh-1');
      expect(isSealed(result.accessToken) && isSealed(result.refreshToken)).toBe(true);
      expect(await encryption.decrypt(result.accessToken)).toBe('access-2');
      const stored = await row(id);
      expect(isSealed(stored.token)).toBe(true);
      expect(await encryption.decrypt(stored.token)).toBe('access-2');
      expect(await encryption.decrypt(stored.refreshToken!)).toBe('refresh-2');
    }
  );

  it('the refresh cron does the same', async () => {
    const { id } = await connect('a', 'access-1', 'refresh-1');
    const { platform, channels } = services();
    const result: any = await channels.refreshToken(await channels.getIntegrationsById(id, org));
    expect(platform.refreshToken).toHaveBeenCalledWith('refresh-1');
    expect(isSealed(result.accessToken)).toBe(true);
  });

  it('a channel it cannot read is not refreshed and not flagged', async () => {
    const error = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    const channel = await raw({ token: 'enc:v1:x:y' });
    const { activity } = services();
    await expect(activity.refreshToken(channel)).resolves.toBe(false);
    await expect(activity.refreshTokenWithCause(channel, 'cause')).resolves.toBe(false);
    expect((await row(channel.id)).refreshNeeded).toBe(false);
    error.mockRestore();
  });

  it('a damaged token counts as a bad one: the channel can be posted, connected again and disconnected', async () => {
    const error = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    const wrap = { model: prisma } as any;
    const posts = new PostsRepository(wrap, wrap, wrap, wrap, wrap, wrap, encryption);
    const damaged = await raw({ internalId: 'a', token: 'enc:v1:x:y', refreshToken: 'enc:v1:x:y' });
    const saved = await prisma.post.create({
      data: { organizationId: org, integrationId: damaged.id, content: 'x', group: randomUUID(), publishDate: new Date() },
    });
    expect((await posts.getPostById(saved.id, org))!.integration).toMatchObject({ token: '', refreshToken: '' });

    expect((await repository.getIntegrationByInternalId(org, 'a'))!.token).toBe('');
    await connect('a', 'access-new');
    expect((await repository.getIntegrationById(org, damaged.id))!.token).toBe('access-new');

    await prisma.integration.update({ where: { id: damaged.id }, data: { token: 'enc:v1:x:y' } });
    await services().integrations.deleteChannel(org, damaged.id);
    expect(await row(damaged.id)).toMatchObject({ token: '', deletedAt: expect.any(Date) });
    error.mockRestore();
  });

  it('reads analytics with the real token, also right after a refresh', async () => {
    const { id } = await connect('a', 'access-1', 'refresh-1');
    const { platform, integrations } = services();
    await integrations.checkAnalytics({ id: org } as any, id, '7');
    await prisma.integration.update({ where: { id }, data: { tokenExpiration: new Date(0) } });
    await integrations.checkAnalytics({ id: org } as any, id, '7');
    expect(platform.analytics.mock.calls.map((c) => c[1])).toEqual(['access-1', 'access-2']);
  });

  it('revokes the real token on disconnect', async () => {
    const { id } = await connect('a', 'access-1');
    const { platform, integrations } = services();
    await integrations.deleteChannel(org, id);
    expect(platform.revokeToken).toHaveBeenCalledWith('access-1');
    expect((await row(id)).token).toBe('');
  });

  it('gives every channel of a shared login the new encrypted token', async () => {
    const root = `root-${randomUUID()}`;
    const main = await raw({ internalId: root, rootInternalId: root, token: 'old' });
    const page = await raw({ rootInternalId: root, token: 'old' });
    await repository.createOrUpdateIntegration(
      undefined, true, org, 'Channel', undefined, 'social', root, 'fake', 'new', 'new-r', 3600
    );
    const stored = await row(page.id);
    expect(await encryption.decrypt(stored.token)).toBe('new');
    expect(stored.token).toBe((await row(main.id)).token);
  });

  it('stores a picked page encrypted and keeps the login refresh token readable', async () => {
    const live = await connect('page', 'old', 'old-r');
    const login = await connect('login', 'user', 'user-r');
    await repository.updateIntegration(login.id, {
      organizationId: org,
      internalId: 'page',
      token: 'page-token',
      inBetweenSteps: false,
    });
    const stored = await row(live.id);
    expect(isSealed(stored.token)).toBe(true);
    expect([await encryption.decrypt(stored.token), await encryption.decrypt(stored.refreshToken)]).toEqual(['page-token', 'user-r']);
  });

  it('YouTube: sees a shared login whichever form each channel is stored in', async () => {
    const wrap = { model: prisma } as any;
    const youtube = new YouTubeDataRepository(wrap, wrap, wrap, wrap, prisma as any, encryption);
    const token = `t-${randomUUID()}`;
    const one = await raw({ providerIdentifier: 'youtube', token });
    const two = await raw({ providerIdentifier: 'youtube', token: await encryption.encrypt(token) });
    const read = async (id: string) => (await youtube.findIntegration(id))!;
    expect((await read(two.id)).token).toBe(token);
    await expect(youtube.sharesGrantWithLiveChannel(await read(one.id))).resolves.toBe(true);
    await expect(youtube.sharesGrantWithLiveChannel(await read(two.id))).resolves.toBe(true);
    // Both encrypted: the same token, but two different stored values.
    const three = await raw({ providerIdentifier: 'youtube', token: await encryption.encrypt(token) });
    await prisma.integration.delete({ where: { id: one.id } });
    expect(three.token).not.toBe(two.token);
    await expect(youtube.sharesGrantWithLiveChannel(await read(two.id))).resolves.toBe(true);
    await prisma.integration.delete({ where: { id: three.id } });
    await expect(youtube.sharesGrantWithLiveChannel(await read(two.id))).resolves.toBe(false);

    await youtube.updateFromProbe(two.id, {
      token: 'probe',
      refreshToken: 'probe-r',
      tokenExpiration: new Date(),
    });
    const probed = await row(two.id);
    expect(isSealed(probed.token) && isSealed(probed.refreshToken)).toBe(true);
    const active = (await youtube.findActive()).find((c) => c.id === two.id);
    expect(active!.refreshToken).toBe('probe-r');
  });

  it('Meta deletion gets the real token, and an empty one for a damaged row', async () => {
    const error = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    const user = `meta-${randomUUID()}`;
    const good = await raw({ rootInternalId: user, token: await encryption.encrypt('meta-1') });
    const damaged = await raw({ rootInternalId: user, token: 'enc:v1:x:y' });
    const byUser = await repository.findMetaIntegrationsByUserId(['fake'], user);
    const byId = await repository.findMetaIntegrationsByIds([good.id, damaged.id]);
    for (const rows of [byUser, byId]) {
      expect(new Map(rows.map((r) => [r.id, r.token]))).toEqual(
        new Map([[good.id, 'meta-1'], [damaged.id, '']])
      );
    }
    await expect(repository.findMetaIntegrationsByIds([])).resolves.toEqual([]);
    await expect(repository.findMetaIntegrationsByUserId([], user)).resolves.toEqual([]);
    error.mockRestore();
  });

  it('gives posts, plugs and refresh lists the real token, and lists no token at all', async () => {
    const { id } = await connect('a', 'access-1', 'refresh-1');
    const wrap = { model: prisma } as any;
    const posts = new PostsRepository(wrap, wrap, wrap, wrap, wrap, wrap, encryption);
    const own = { model: scope(prisma) } as any;
    const mine = new IntegrationRepository(own, own, own, own, own, own, encryption);
    const group = randomUUID();
    const saved = await prisma.post.create({
      data: { organizationId: org, integrationId: id, content: 'x', group, publishDate: new Date() },
    });
    const plug = await prisma.plugs.create({
      data: { organizationId: org, integrationId: id, plugFunction: 'f', data: '[]', activated: true },
    });
    const inside = (await posts.inTransaction(prisma as any).getPostById(saved.id, org))!;
    const channels = [
      (await posts.getPost(saved.id, true, org))!.integration,
      (await posts.getPostById(saved.id, org))!.integration,
      (await posts.getPostsByGroup(org, group))[0]!.integration,
      inside.integration,
      (await repository.getPlug(plug.id))!.integration,
      await repository.getIntegrationByInternalId(org, 'a'),
      (await mine.needsToBeRefreshed())[0],
    ] as any[];
    expect(channels.map((c) => c.token)).toEqual(channels.map(() => 'access-1'));
    expect(JSON.stringify(await repository.getIntegrationsList(org))).not.toMatch(/token"|enc:v1/i);
  });

  it('the start check passes with the right key or one damaged row, and stops the app otherwise', async () => {
    await expect(checkStoredTokens()).resolves.toBeUndefined();
    await connect('a', 'access-1');
    await raw({ token: 'enc:v1:x:y' });
    await expect(checkStoredTokens()).resolves.toBeUndefined();
    settings('on', randomBytes(32).toString('base64'));
    await expect(checkStoredTokens()).rejects.toThrow('ENCRYPTION_KEY');
    settings('off');
    await expect(checkStoredTokens()).rejects.toThrow('ENCRYPTION_KEY');
  });

  describe('converting what is already stored', () => {
    const encryptAll = async () => {
      const wrap = { model: scope(prisma) } as any;
      repository = new IntegrationRepository(wrap, wrap, wrap, wrap, wrap, wrap, encryption);
      const { channels } = services();
      const total = { changed: 0, failed: 0 };
      for (let after: string | undefined; ; ) {
        const page = await channels.encryptStoredTokens(after);
        total.changed += page.changed;
        total.failed += page.failed;
        if (!page.lastId) return total;
        after = page.lastId;
      }
    };
    const old = new Date('2026-01-01T00:00:00Z');

    it('encrypts every plain token once, and gives all of them back in reverse', async () => {
      const plain = await raw({ token: 'access', refreshToken: 'refresh', updatedAt: old });
      const half = await raw({ token: await encryption.encrypt('done'), refreshToken: 'refresh' });
      const blank = await raw({ token: '' });

      await expect(encryptAll()).resolves.toEqual({ changed: 2, failed: 0 });
      await expect(encryptAll()).resolves.toEqual({ changed: 0, failed: 0 });
      const stored = await row(plain.id);
      expect(isSealed(stored.token) && isSealed(stored.refreshToken)).toBe(true);
      expect(stored.updatedAt).toEqual(old);
      expect((await row(half.id)).token).toBe(half.token);
      expect((await row(blank.id)).token).toBe('');

      await expect(decryptStoredTokens(scope(prisma), true)).rejects.toThrow('ENCRYPTION_READ_ONLY');
      settings('read only');
      await expect(encryptAll()).rejects.toThrow('The encryption is off');
      await expect(decryptStoredTokens(scope(prisma), false)).resolves.toMatchObject({
        encrypted: 2,
        decrypted: 0,
      });
      expect(isSealed((await row(plain.id)).token)).toBe(true);
      await expect(decryptStoredTokens(scope(prisma), true)).resolves.toMatchObject({ decrypted: 2 });
      expect(await row(plain.id)).toMatchObject({ token: 'access', refreshToken: 'refresh', updatedAt: old });
      expect((await row(half.id)).token).toBe('done');
    });

    it('encrypting does not overwrite a token the app refreshed in the meantime', async () => {
      const readBefore = await raw({ token: 'access' });
      await prisma.integration.update({ where: { id: readBefore.id }, data: { token: 'newer' } });
      await expect(repository.encryptStoredTokens(readBefore)).resolves.toBe(false);
      expect((await row(readBefore.id)).token).toBe('newer');
    });

    it('counts a channel it cannot store and goes on with the next', async () => {
      const error = jest.spyOn(console, 'error').mockImplementation(() => undefined);
      await raw({ token: 'one' });
      await raw({ token: 'two' });
      const failing = jest
        .spyOn(IntegrationRepository.prototype, 'encryptStoredTokens')
        .mockRejectedValueOnce(new Error('database busy'));
      await expect(encryptAll()).resolves.toEqual({ changed: 1, failed: 1 });
      failing.mockRestore();
      error.mockRestore();
    });

    it('works through more than one batch', async () => {
      const token = await encryption.encrypt('t');
      await prisma.integration.createMany({
        data: Array.from({ length: 201 }, (_, i) => ({
          organizationId: org,
          internalId: `many-${i}`,
          name: 'c',
          providerIdentifier: 'fake',
          type: 'social',
          token,
        })),
      });
      settings('read only');
      await expect(decryptStoredTokens(scope(prisma), true)).resolves.toMatchObject({ decrypted: 201 });
    });

    it('does not overwrite a token the app refreshed in the meantime, and leaves a damaged one', async () => {
      const { id } = await raw({ token: await encryption.encrypt('access') });
      const damaged = await raw({ token: 'enc:v1:x:y' });
      settings('read only');
      const racing = scope(prisma).$extends({
        query: {
          integration: {
            updateMany: async ({ args, query }) => {
              await prisma.integration.update({ where: { id }, data: { token: 'newer' } });
              return query(args);
            },
          },
        },
      }) as unknown as PrismaClient;
      await expect(decryptStoredTokens(racing, true)).resolves.toMatchObject({
        decrypted: 0,
        changedMeanwhile: [id],
        unreadable: [damaged.id],
      });
      expect((await row(id)).token).toBe('newer');
    });

    it('the command only looks unless told otherwise, and never prints a token', async () => {
      const log = jest.spyOn(console, 'log').mockImplementation(() => undefined);
      const plain = await raw({ token: 'very-secret' });
      const stored = await raw({ token: await encryption.encrypt('very-secret') });
      await runStoredTokens(['status']);
      await runStoredTokens(['decrypt']);
      const printed = JSON.stringify(log.mock.calls);
      expect(printed).toContain('dry run');
      expect(printed).not.toMatch(/very-secret|enc:v1/);
      expect((await row(plain.id)).token).toBe('very-secret');
      expect((await row(stored.id)).token).toBe(stored.token);
      await expect(runStoredTokens([])).rejects.toThrow('Usage');
      await expect(runStoredTokens(['decrypt', '--aply'])).rejects.toThrow('Usage');
    });
  });
});
