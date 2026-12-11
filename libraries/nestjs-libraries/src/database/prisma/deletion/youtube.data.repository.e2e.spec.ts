/**
 * The YouTube notification cleanup against a real Postgres: the Prisma
 * filters (contains, case-insensitive patterns, the "no connected YouTube
 * channel" relation filter) are only proven by running them.
 * Skipped unless DB_E2E_DATABASE_URL points at a throwaway database with the
 * schema pushed (CI does this).
 */
import { randomUUID } from 'crypto';
import { PrismaClient } from '@prisma/client';
import { YouTubeDataRepository } from '@gitroom/nestjs-libraries/database/prisma/deletion/youtube.data.repository';
import { IntegrationRepository } from '@gitroom/nestjs-libraries/database/prisma/integrations/integration.repository';

const DATABASE_URL = process.env.DB_E2E_DATABASE_URL;
const describeDb = DATABASE_URL ? describe : describe.skip;

describeDb('YouTubeDataRepository notifications (real Postgres)', () => {
  let prisma: PrismaClient;
  let repository: YouTubeDataRepository;
  const orgIds: string[] = [];
  const DAY = 24 * 60 * 60 * 1000;
  const now = new Date();
  const cutoff = new Date(now.getTime() - 30 * DAY);

  const makeOrg = async () => {
    const org = await prisma.organization.create({ data: { name: `e2e-yt-${randomUUID()}` } });
    orgIds.push(org.id);
    return org.id;
  };

  const makeChannel = (organizationId: string, over: Record<string, any> = {}) =>
    prisma.integration.create({
      data: {
        organizationId,
        internalId: `UC${randomUUID()}`,
        name: 'Test channel',
        providerIdentifier: 'youtube',
        type: 'social',
        token: 'access',
        ...over,
      },
    });

  const notice = (organizationId: string, content: string, over: Record<string, any> = {}) =>
    prisma.notifications.create({ data: { organizationId, content, ...over } });

  const remaining = (organizationId: string) =>
    prisma.notifications
      .findMany({ where: { organizationId }, select: { content: true } })
      .then((rows) => rows.map((r) => r.content).sort());

  beforeAll(() => {
    prisma = new PrismaClient({ datasources: { db: { url: DATABASE_URL } } });
    const wrap = { model: prisma } as any;
    repository = new YouTubeDataRepository(wrap, wrap, wrap, wrap, prisma as any);
  });

  afterAll(async () => {
    await prisma.notifications.deleteMany({ where: { organizationId: { in: orgIds } } });
    await prisma.post.deleteMany({ where: { organizationId: { in: orgIds } } });
    await prisma.integration.deleteMany({ where: { organizationId: { in: orgIds } } });
    await prisma.organization.deleteMany({ where: { id: { in: orgIds } } });
    await prisma.$disconnect();
  });

  it('purgeIntegration deletes the channel’s publish notices in its own Workspace only', async () => {
    const org = await makeOrg();
    const otherOrg = await makeOrg();
    const channel = await makeChannel(org);
    await makeChannel(otherOrg);
    await prisma.post.create({
      data: {
        organizationId: org,
        integrationId: channel.id,
        content: 'my video',
        group: randomUUID(),
        publishDate: now,
        releaseId: 'vidA1234567',
        releaseURL: 'https://www.youtube.com/watch?v=vidA1234567',
      },
    });
    await notice(org, 'Your post has been published on Youtube at https://www.youtube.com/watch?v=vidA1234567');
    await notice(org, 'Linked elsewhere', { link: 'https://youtu.be/vidA1234567' });
    await notice(org, 'Your post has been published on X at https://x.com/post/1');
    await notice(otherOrg, 'Your post has been published on Youtube at https://www.youtube.com/watch?v=vidA1234567');

    const refs = await repository.getVideoRefs(channel.id);
    expect(refs.sort()).toEqual(['https://www.youtube.com/watch?v=vidA1234567', 'vidA1234567']);

    await repository.purgeIntegration(channel.id, [], { organizationId: org, videoRefs: refs });

    await expect(remaining(org)).resolves.toEqual(['Your post has been published on X at https://x.com/post/1']);
    // The same video quoted in another Workspace is that Workspace's channel's job.
    await expect(remaining(otherOrg)).resolves.toHaveLength(1);
  });

  it('deleteYouTubeNotifications clears Workspaces with no connected YouTube channel, and anything past the cutoff', async () => {
    const noChannel = await makeOrg(); // only a tombstone left
    await makeChannel(noChannel, { name: 'Deleted channel', internalId: `deleted_${randomUUID()}`, deletedAt: now });
    const connected = await makeOrg();
    await makeChannel(connected);

    await notice(noChannel, 'Your post has been published on Youtube at https://www.YouTube.com/watch?v=abc');
    await notice(noChannel, 'A short at https://www.youtube.com/shorts/xyz');
    await notice(noChannel, 'Your post has been published on LinkedIn at https://linkedin.com/1');
    await notice(connected, 'Recent: https://youtu.be/recent');
    await notice(connected, 'Old: https://youtu.be/old', { createdAt: new Date(cutoff.getTime() - DAY) });
    await notice(connected, 'Old but not YouTube', { createdAt: new Date(cutoff.getTime() - DAY) });

    const { count } = await repository.deleteYouTubeNotifications(cutoff);

    expect(count).toBeGreaterThanOrEqual(3);
    await expect(remaining(noChannel)).resolves.toEqual([
      'Your post has been published on LinkedIn at https://linkedin.com/1',
    ]);
    await expect(remaining(connected)).resolves.toEqual([
      'Old but not YouTube',
      'Recent: https://youtu.be/recent',
    ]);
  });
});

describeDb('YouTubeDataRepository grants, windows and requests (real Postgres)', () => {
  let prisma: PrismaClient;
  let repository: YouTubeDataRepository;
  let integrations: IntegrationRepository;
  const orgIds: string[] = [];
  const userIds: string[] = [];
  const DAY = 24 * 60 * 60 * 1000;
  const now = new Date();
  const daysAgo = (d: number) => new Date(now.getTime() - d * DAY);

  const makeOrg = async (over: Record<string, any> = {}) => {
    const org = await prisma.organization.create({
      data: { name: `e2e-yt-${randomUUID()}`, ...over },
    });
    orgIds.push(org.id);
    return org.id;
  };

  const makeChannel = (organizationId: string, over: Record<string, any> = {}) =>
    prisma.integration.create({
      data: {
        organizationId,
        internalId: `UC${randomUUID()}`,
        name: 'Test channel',
        providerIdentifier: 'youtube',
        type: 'social',
        token: `access-${randomUUID()}`,
        refreshToken: `refresh-${randomUUID()}`,
        rootInternalId: `google-${randomUUID()}`,
        ...over,
      },
    });

  const member = async (organizationId: string, email: string, role: 'SUPERADMIN' | 'ADMIN' | 'USER') => {
    const user =
      (await prisma.user.findFirst({ where: { email, providerName: 'LOCAL' } })) ||
      (await prisma.user.create({
        data: { email, providerName: 'LOCAL', timezone: 0 } as any,
      }));
    if (!userIds.includes(user.id)) userIds.push(user.id);
    await prisma.userOrganization.create({ data: { userId: user.id, organizationId, role } });
  };

  beforeAll(() => {
    prisma = new PrismaClient({ datasources: { db: { url: DATABASE_URL } } });
    const wrap = { model: prisma } as any;
    repository = new YouTubeDataRepository(wrap, wrap, wrap, wrap, prisma as any);
    integrations = new IntegrationRepository(wrap, wrap, wrap, wrap, wrap, wrap);
  });

  afterAll(async () => {
    await prisma.notifications.deleteMany({ where: { organizationId: { in: orgIds } } });
    await prisma.userOrganization.deleteMany({ where: { organizationId: { in: orgIds } } });
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await prisma.post.deleteMany({ where: { organizationId: { in: orgIds } } });
    await prisma.integration.deleteMany({ where: { organizationId: { in: orgIds } } });
    await prisma.organization.deleteMany({ where: { id: { in: orgIds } } });
    await prisma.$disconnect();
  });

  it('sees a live channel on the same Google account, in any Workspace and for Google Business Profile', async () => {
    const google = `google-${randomUUID()}`;
    const org = await makeOrg();
    const other = await makeOrg();
    const target = await makeChannel(org, { rootInternalId: google, deletedAt: now });

    await expect(repository.sharesGrantWithLiveChannel(target)).resolves.toBe(false);

    const gmb = await makeChannel(other, { rootInternalId: google, providerIdentifier: 'gmb' });
    await expect(repository.sharesGrantWithLiveChannel(target)).resolves.toBe(true);

    await prisma.integration.update({ where: { id: gmb.id }, data: { deletedAt: now } });
    await expect(repository.sharesGrantWithLiveChannel(target)).resolves.toBe(false);

    // Same refresh token, no shared account id.
    await makeChannel(other, { refreshToken: target.refreshToken });
    await expect(repository.sharesGrantWithLiveChannel(target)).resolves.toBe(true);
  });

  it('does not count pickers, tombstones, other providers or deleted Workspaces as live holders', async () => {
    const google = `google-${randomUUID()}`;
    const org = await makeOrg();
    const gone = await makeOrg({ deletedAt: now });
    const target = await makeChannel(org, { rootInternalId: google, deletedAt: now });
    await makeChannel(org, { rootInternalId: google, inBetweenSteps: true });
    await makeChannel(org, { rootInternalId: google, name: 'Deleted channel', internalId: `deleted_${randomUUID()}` });
    await makeChannel(org, { rootInternalId: google, providerIdentifier: 'linkedin' });
    await makeChannel(gone, { rootInternalId: google });

    await expect(repository.sharesGrantWithLiveChannel(target)).resolves.toBe(false);
  });

  it('same channel added twice: the abandoned picker row keeps no token, so its purge cannot revoke the live one', async () => {
    const org = await makeOrg();
    const google = `google-${randomUUID()}`;
    const live = await makeChannel(org, { internalId: 'UC-same', rootInternalId: google });
    const picker = await makeChannel(org, {
      internalId: google,
      rootInternalId: google,
      inBetweenSteps: true,
      refreshToken: 'fresh-refresh',
      token: 'fresh-access',
    });

    await integrations.updateIntegration(picker.id, {
      internalId: 'UC-same',
      organizationId: org,
      name: 'Same channel',
      inBetweenSteps: false,
      token: 'fresh-access-2',
      // Would be fetched and copied into storage for any other provider.
      picture: 'https://yt3.ggpht.com/same=s88',
    });

    const abandoned = await prisma.integration.findUnique({ where: { id: picker.id } });
    const kept = await prisma.integration.findUnique({ where: { id: live.id } });
    expect(abandoned!.deletedAt).not.toBeNull();
    expect(abandoned!.token).toBe('');
    expect(abandoned!.refreshToken).toBeNull();
    expect(kept!.refreshToken).toBe('fresh-refresh');
    expect(kept!.deletedAt).toBeNull();
    expect(kept!.picture).toBe('https://yt3.ggpht.com/same=s88');

    // The purge picks it up, finds nothing to revoke with, and the live row
    // still holds the grant anyway.
    expect(await repository.findPendingPurge(daysAgo(1))).toContain(picker.id);
    await expect(repository.sharesGrantWithLiveChannel(abandoned!)).resolves.toBe(true);
  });

  it('purges pickers abandoned for a day, not ones in use', async () => {
    const org = await makeOrg();
    const fresh = await makeChannel(org, { inBetweenSteps: true });
    const old = await makeChannel(org, { inBetweenSteps: true });
    await prisma.$executeRaw`UPDATE "Integration" SET "updatedAt" = ${daysAgo(2)} WHERE id = ${old.id}`;

    const pending = await repository.findPendingPurge(daysAgo(1));

    expect(pending).toContain(old.id);
    expect(pending).not.toContain(fresh.id);
  });

  it('finds expired reconnects, windows not started, stale and to-be-warned channels', async () => {
    const org = await makeOrg();
    const expired = await makeChannel(org, { refreshNeeded: true, refreshNeededAt: daysAgo(8) });
    const waiting = await makeChannel(org, { refreshNeeded: true, refreshNeededAt: daysAgo(2) });
    const legacy = await makeChannel(org, { refreshNeeded: true, refreshNeededAt: null });
    const stale = await makeChannel(org, { metadataRefreshedAt: daysAgo(25) });
    const warn = await makeChannel(org, { metadataRefreshedAt: daysAgo(18) });
    const freshlyRefreshed = await makeChannel(org, { metadataRefreshedAt: now, createdAt: daysAgo(90) });

    const expiredIds = await repository.findExpiredReconnects(daysAgo(7));
    expect(expiredIds).toContain(expired.id);
    expect(expiredIds).not.toContain(waiting.id);
    expect(expiredIds).not.toContain(legacy.id);

    const noWindow = (await repository.findFlaggedWithoutWindow()).map((r) => r.id);
    expect(noWindow).toEqual(expect.arrayContaining([legacy.id]));
    expect(noWindow).not.toContain(waiting.id);
    await expect(repository.startReconnectWindow(legacy.id)).resolves.toBe(true);
    await expect(repository.startReconnectWindow(legacy.id)).resolves.toBe(false);

    const staleIds = await repository.findStaleMetadata(daysAgo(24));
    expect(staleIds).toContain(stale.id);
    expect(staleIds).not.toContain(warn.id);
    expect(staleIds).not.toContain(freshlyRefreshed.id);

    const warnIds = (await repository.findMetadataWarnings(daysAgo(17))).map((r) => r.id);
    expect(warnIds).toEqual(expect.arrayContaining([stale.id, warn.id]));
    expect(warnIds).not.toContain(freshlyRefreshed.id);
    await expect(repository.markMetadataWarned(warn.id)).resolves.toBe(true);
    await expect(repository.markMetadataWarned(warn.id)).resolves.toBe(false);
    expect((await repository.findMetadataWarnings(daysAgo(17))).map((r) => r.id)).not.toContain(warn.id);

    // A refresh clears the warning.
    await repository.updateFromProbe(warn.id, { token: 't', tokenExpiration: now, name: 'n' });
    const after = await prisma.integration.findUnique({ where: { id: warn.id } });
    expect(after!.metadataWarnedAt).toBeNull();
  });

  it('lifts a reconnect flag, but never on a deleted row', async () => {
    const org = await makeOrg();
    const flagged = await makeChannel(org, { refreshNeeded: true, refreshNeededAt: daysAgo(2) });
    const deleted = await makeChannel(org, { refreshNeeded: true, refreshNeededAt: daysAgo(2), deletedAt: now });

    await expect(repository.clearReconnectFlag(flagged.id)).resolves.toBe(true);
    await expect(repository.clearReconnectFlag(deleted.id)).resolves.toBe(false);
    const row = await prisma.integration.findUnique({ where: { id: flagged.id } });
    expect(row!.refreshNeeded).toBe(false);
    expect(row!.refreshNeededAt).toBeNull();
  });

  it('video IDs: lists, marks refreshed, clears deleted ones with their notices, and expires unrefreshed ones', async () => {
    const org = await makeOrg();
    const channel = await makeChannel(org);
    const linkedin = await makeChannel(org, { providerIdentifier: 'linkedin' });
    const post = (integrationId: string, releaseId: string | null, over: Record<string, any> = {}) =>
      prisma.post.create({
        data: {
          organizationId: org,
          integrationId,
          content: 'x',
          group: randomUUID(),
          publishDate: now,
          releaseId,
          releaseURL: releaseId ? `https://www.youtube.com/watch?v=${releaseId}` : null,
          ...over,
        },
      });
    const kept = await post(channel.id, 'keepVid0001');
    const gone = await post(channel.id, 'goneVid0001');
    const old = await post(channel.id, 'oldVid00001', { releaseRefreshedAt: daysAgo(25) });
    const blank = await post(channel.id, '');
    const otherProvider = await post(linkedin.id, 'li-1', { releaseRefreshedAt: daysAgo(31) });
    await prisma.notifications.create({
      data: { organizationId: org, content: 'Your post has been published on Youtube at https://www.youtube.com/watch?v=goneVid0001' },
    });
    await prisma.notifications.create({
      data: { organizationId: org, content: 'Your post has been published on Youtube at https://www.youtube.com/watch?v=keepVid0001' },
    });

    expect((await repository.getStoredVideoIds(channel.id)).sort()).toEqual(['goneVid0001', 'keepVid0001', 'oldVid00001']);

    await repository.markVideosRefreshed(channel.id, ['keepVid0001']);
    await repository.clearVideos(channel.id, org, ['goneVid0001']);
    const { count } = await repository.clearUnrefreshedVideos(daysAgo(24));
    expect(count).toBeGreaterThanOrEqual(1);

    const read = (id: string) => prisma.post.findUnique({ where: { id } });
    const k = await read(kept.id);
    expect(k!.releaseId).toBe('keepVid0001');
    expect(k!.releaseRefreshedAt).not.toBeNull();
    expect((await read(gone.id))!.releaseId).toBeNull();
    expect((await read(gone.id))!.releaseURL).toBeNull();
    expect((await read(old.id))!.releaseId).toBeNull();
    expect((await read(blank.id))!.releaseId).toBe('');
    expect((await read(otherProvider.id))!.releaseId).toBe('li-1');
    const notices = await prisma.notifications.findMany({ where: { organizationId: org }, select: { content: true } });
    expect(notices.map((n) => n.content)).toEqual([
      'Your post has been published on Youtube at https://www.youtube.com/watch?v=keepVid0001',
    ]);
  });

  it('an emailed request reaches only Workspaces where the email is owner or admin, and lists the role', async () => {
    const email = `e2e-${randomUUID()}@example.test`;
    const owned = await makeOrg();
    const administered = await makeOrg();
    const joined = await makeOrg();
    await member(owned, email, 'SUPERADMIN');
    const ownedChannel = await makeChannel(owned);
    const adminChannel = await makeChannel(administered);
    const memberChannel = await makeChannel(joined);
    // The same person as ADMIN and plain member elsewhere: one user row each
    // is how a second sign-in method looks too.
    await member(administered, email.toUpperCase(), 'ADMIN');
    await member(joined, email, 'USER');

    const targets = await repository.findRequestTargets({ email });
    const ids = targets.map((t) => t.id);

    expect(ids).toEqual(expect.arrayContaining([ownedChannel.id, adminChannel.id]));
    expect(ids).not.toContain(memberChannel.id);
    expect(targets.find((t) => t.id === ownedChannel.id)!.requesterRoles).toEqual(['SUPERADMIN']);
    expect(targets.find((t) => t.id === adminChannel.id)!.requesterRoles).toEqual(['ADMIN']);

    // By id, no role filter and no roles listed.
    const byId = await repository.findRequestTargets({ integrationId: memberChannel.id });
    expect(byId).toEqual([
      expect.not.objectContaining({ requesterRoles: expect.anything() }),
    ]);
    expect(byId[0].id).toBe(memberChannel.id);
  });
});
