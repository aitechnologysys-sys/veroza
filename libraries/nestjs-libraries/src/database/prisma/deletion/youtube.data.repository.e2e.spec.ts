/**
 * The YouTube notification cleanup against a real Postgres: the Prisma
 * filters (contains, case-insensitive patterns, the "no connected YouTube
 * channel" relation filter) are only proven by running them.
 * Skipped unless DB_E2E_DATABASE_URL points at a throwaway database with the
 * schema pushed (CI does this).
 */
import { EncryptionService } from '@gitroom/nestjs-libraries/services/encryption.service';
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
    repository = new YouTubeDataRepository(wrap, wrap, wrap, wrap, prisma as any, new EncryptionService());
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

  it('purgeIntegration of the last YouTube channel deletes every YouTube notice of the Workspace', async () => {
    const org = await makeOrg();
    const channel = await makeChannel(org, { name: 'Cooking With Ana' });
    await notice(org, 'An error occurred while posting on youtube: Your account is not verified');
    await notice(org, 'Could not refresh your youtube channel quotaExceeded. Please go back');
    await notice(org, 'We couldn\'t post to youtube for Cooking With Ana because it\'s disabled');
    await notice(org, 'Your post has been published on LinkedIn at https://linkedin.com/1');

    await repository.purgeIntegration(channel.id, [], { organizationId: org, videoRefs: [] });

    await expect(remaining(org)).resolves.toEqual([
      'Your post has been published on LinkedIn at https://linkedin.com/1',
    ]);
  });

  it('purgeIntegration with other YouTube channels left keeps only the YouTube notices naming one of them', async () => {
    const org = await makeOrg();
    const other = await makeOrg();
    const channel = await makeChannel(org, { name: 'Cooking With Ana' });
    await makeChannel(org, { name: 'Travel Vlog' });
    await makeChannel(org, { name: 'Gone Channel', deletedAt: now }); // not live: does not protect
    await makeChannel(other, { name: 'Elsewhere' });
    await notice(org, 'Error posting on youtube for Cooking With Ana: quotaExceeded');
    // Unnamed YouTube error text: cannot be tied to one channel, so it goes.
    await notice(org, 'An error occurred while posting on youtube: The request cannot be completed because you have exceeded your quota');
    await notice(org, 'Could not refresh your youtube channel invalid_grant. Please go back');
    await notice(org, 'We couldn\'t post to youtube for Gone Channel because it\'s disabled');
    // Names a remaining channel (any letter case): kept.
    await notice(org, 'We couldn\'t post to youtube for travel vlog because you need to reconnect it');
    // Not about YouTube: kept, even when it quotes the deleted channel's name.
    await notice(org, 'Cooking With Ana is also on LinkedIn');
    await notice(org, 'Your post has been published on LinkedIn at https://linkedin.com/1');
    // Another Workspace: untouched.
    await notice(other, 'An error occurred while posting on youtube: quota');

    await repository.purgeIntegration(channel.id, [], { organizationId: org, videoRefs: [] });

    await expect(remaining(org)).resolves.toEqual([
      'Cooking With Ana is also on LinkedIn',
      'We couldn\'t post to youtube for travel vlog because you need to reconnect it',
      'Your post has been published on LinkedIn at https://linkedin.com/1',
    ]);
    await expect(remaining(other)).resolves.toHaveLength(1);
  });

  it('deleteYouTubeNotifications deletes every notice about YouTube past the cutoff, links or not', async () => {
    const org = await makeOrg();
    await makeChannel(org);
    const old = { createdAt: new Date(cutoff.getTime() - DAY) };
    await notice(org, 'An error occurred while posting on youtube: Your account is not verified', old);
    await notice(org, 'We couldn\'t post to YouTube for Old Name', old);
    await notice(org, 'Old LinkedIn notice', old);
    await notice(org, 'Recent: An error occurred while posting on youtube: quota');

    await repository.deleteYouTubeNotifications(cutoff);

    await expect(remaining(org)).resolves.toEqual([
      'Old LinkedIn notice',
      'Recent: An error occurred while posting on youtube: quota',
    ]);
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
    await notice(connected, 'Old LinkedIn post', { createdAt: new Date(cutoff.getTime() - DAY) });

    const { count } = await repository.deleteYouTubeNotifications(cutoff);

    expect(count).toBeGreaterThanOrEqual(3);
    await expect(remaining(noChannel)).resolves.toEqual([
      'Your post has been published on LinkedIn at https://linkedin.com/1',
    ]);
    await expect(remaining(connected)).resolves.toEqual([
      'Old LinkedIn post',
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
    repository = new YouTubeDataRepository(wrap, wrap, wrap, wrap, prisma as any, new EncryptionService());
    integrations = new IntegrationRepository(wrap, wrap, wrap, wrap, wrap, wrap, new EncryptionService());
  });

  afterAll(async () => {
    await prisma.notifications.deleteMany({ where: { organizationId: { in: orgIds } } });
    await prisma.errors.deleteMany({ where: { organizationId: { in: orgIds } } });
    await prisma.plugs.deleteMany({ where: { organizationId: { in: orgIds } } });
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

  // A picker row as the sign-in step leaves it: the Google account ID as both
  // internalId and rootInternalId, no channel picked yet.
  const makePicker = (org: string) => {
    const google = `google-${randomUUID()}`;
    return makeChannel(org, { inBetweenSteps: true, internalId: google, rootInternalId: google });
  };
  const age = (id: string, days: number) =>
    prisma.$executeRaw`UPDATE "Integration" SET "updatedAt" = ${daysAgo(days)} WHERE id = ${id}`;

  it('a reconnect through the picker stamps fresh channel details on the live row', async () => {
    const org = await makeOrg();
    const google = `google-${randomUUID()}`;
    const live = await makeChannel(org, {
      rootInternalId: google,
      metadataRefreshedAt: daysAgo(20),
      metadataWarnedAt: daysAgo(3),
    });
    const picker = await makeChannel(org, {
      inBetweenSteps: true,
      internalId: google,
      rootInternalId: google,
    });
    const at = new Date();

    // What IntegrationService.saveProviderPage passes for YouTube.
    await integrations.updateIntegration(picker.id, {
      internalId: live.internalId,
      organizationId: org,
      name: 'Fresh name',
      inBetweenSteps: false,
      metadataRefreshedAt: at,
      metadataWarnedAt: null,
    } as any);

    const row = await prisma.integration.findUnique({ where: { id: live.id } });
    expect(row!.metadataRefreshedAt!.getTime()).toBe(at.getTime());
    expect(row!.metadataWarnedAt).toBeNull();
    expect(await repository.findStaleMetadata(daysAgo(17))).not.toContain(live.id);
  });

  it('purges pickers abandoned for a day, not ones in use', async () => {
    const org = await makeOrg();
    const fresh = await makePicker(org);
    const old = await makePicker(org);
    await age(old.id, 2);

    const pending = await repository.findPendingPurge(daysAgo(1));

    expect(pending).toContain(old.id);
    expect(pending).not.toContain(fresh.id);
  });

  it('never purges a picked channel that a failed refresh left in the picker state', async () => {
    const org = await makeOrg();
    const stuck = await makeChannel(org, { inBetweenSteps: true });
    const legacy = await makeChannel(org, { inBetweenSteps: true, rootInternalId: null });
    await age(stuck.id, 5);
    await age(legacy.id, 5);

    const pending = await repository.findPendingPurge(daysAgo(1));

    expect(pending).not.toContain(stuck.id);
    expect(pending).not.toContain(legacy.id);
    const found = (await repository.findStuckPickedChannels()).map((r) => r.id);
    expect(found).toEqual(expect.arrayContaining([stuck.id, legacy.id]));
  });

  it('a stuck channel moves to the reconnect flow once, keeping a running window', async () => {
    const org = await makeOrg();
    const picker = await makePicker(org);
    const stuck = await makeChannel(org, { inBetweenSteps: true });
    const windowStart = daysAgo(3);
    const flaggedEarlier = await makeChannel(org, {
      inBetweenSteps: true,
      refreshNeeded: true,
      refreshNeededAt: windowStart,
    });

    expect((await repository.findStuckPickedChannels()).map((r) => r.id)).not.toContain(picker.id);
    await expect(repository.moveStuckChannelToReconnect(stuck.id)).resolves.toBe(true);
    await expect(repository.moveStuckChannelToReconnect(stuck.id)).resolves.toBe(false);
    await expect(repository.moveStuckChannelToReconnect(flaggedEarlier.id)).resolves.toBe(true);

    const moved = await prisma.integration.findUnique({ where: { id: stuck.id } });
    expect(moved).toMatchObject({ inBetweenSteps: false, refreshNeeded: true });
    expect(moved!.refreshNeededAt).not.toBeNull();
    const kept = await prisma.integration.findUnique({ where: { id: flaggedEarlier.id } });
    expect(kept!.refreshNeededAt!.getTime()).toBe(windowStart.getTime());
    // Back in the connected set, so the daily check can heal it or the window can expire.
    expect((await repository.findActive()).map((r) => r.id)).toContain(stuck.id);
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

  it('two channels on one Google login: deleting one keeps the grant for the other, deleting both frees it', async () => {
    const org = await makeOrg();
    const google = `google-${randomUUID()}`;
    const first = await makeChannel(org, { rootInternalId: google });
    const second = await makeChannel(org, { rootInternalId: google });

    await repository.retire(first.id);
    await expect(repository.sharesGrantWithLiveChannel(first)).resolves.toBe(true);

    await repository.retire(second.id);
    await expect(repository.sharesGrantWithLiveChannel(first)).resolves.toBe(false);
    await expect(repository.sharesGrantWithLiveChannel(second)).resolves.toBe(false);
  });

  it('findPendingPurge: disconnected channels and channels of deleted Workspaces, not connected ones', async () => {
    const org = await makeOrg();
    const gone = await makeOrg({ deletedAt: now });
    const retired = await makeChannel(org, { deletedAt: now });
    const inDeletedOrg = await makeChannel(gone);
    const connected = await makeChannel(org);
    const flagged = await makeChannel(org, { refreshNeeded: true, refreshNeededAt: daysAgo(30) });

    const pending = await repository.findPendingPurge(daysAgo(1));

    expect(pending).toEqual(expect.arrayContaining([retired.id, inDeletedOrg.id]));
    expect(pending).not.toContain(connected.id);
    // Expired reconnects are the breaker-guarded list, not this one.
    expect(pending).not.toContain(flagged.id);
  });

  it('countWorkspaces and countConnectedWorkspaces count each Workspace once', async () => {
    const org = await makeOrg();
    const other = await makeOrg();
    const before = await repository.countConnectedWorkspaces();
    const a = await makeChannel(org);
    const b = await makeChannel(org);
    const c = await makeChannel(other);
    await makeChannel(other, { inBetweenSteps: true, internalId: 'g', rootInternalId: 'g' });

    await expect(repository.countWorkspaces([a.id, b.id, c.id])).resolves.toBe(2);
    await expect(repository.countWorkspaces([])).resolves.toBe(0);
    await expect(repository.countConnectedWorkspaces()).resolves.toBe(before + 2);
  });

  it('findActive and countConnected: connected and flagged channels only', async () => {
    const org = await makeOrg();
    const gone = await makeOrg({ deletedAt: now });
    const connected = await makeChannel(org);
    const flagged = await makeChannel(org, { refreshNeeded: true, refreshNeededAt: now });
    const picker = await makeChannel(org, { inBetweenSteps: true });
    const retired = await makeChannel(org, { deletedAt: now });
    const inDeletedOrg = await makeChannel(gone);
    const other = await makeChannel(org, { providerIdentifier: 'linkedin' });

    const ids = (await repository.findActive()).map((r) => r.id);

    expect(ids).toEqual(expect.arrayContaining([connected.id, flagged.id]));
    for (const excluded of [picker, retired, inDeletedOrg, other]) {
      expect(ids).not.toContain(excluded.id);
    }
    expect(await repository.countConnected()).toBeGreaterThanOrEqual(2);
  });

  it('purgeIntegration: one transaction leaves a placeholder and clears every YouTube value', async () => {
    const org = await makeOrg();
    const retiredAt = daysAgo(2);
    const channel = await makeChannel(org, {
      deletedAt: retiredAt,
      picture: 'https://yt3.ggpht.com/x',
      profile: '@handle',
      customInstanceDetails: '{"a":1}',
      additionalSettings: '[{"x":1}]',
      refreshNeeded: true,
      refreshNeededAt: daysAgo(3),
      metadataRefreshedAt: daysAgo(1),
      metadataWarnedAt: daysAgo(1),
    });
    const post = await prisma.post.create({
      data: {
        organizationId: org,
        integrationId: channel.id,
        content: 'my own text',
        group: randomUUID(),
        publishDate: now,
        releaseId: 'vidP0000001',
        releaseURL: 'https://www.youtube.com/watch?v=vidP0000001',
        releaseRefreshedAt: now,
        error: 'quotaExceeded',
      },
    });
    await prisma.errors.create({
      data: { organizationId: org, postId: post.id, platform: 'youtube', message: 'm', body: '{"api":"response"}' },
    });
    await prisma.plugs.create({
      data: { organizationId: org, integrationId: channel.id, plugFunction: 'autoRepost', data: '{}' },
    });

    await repository.purgeIntegration(channel.id, [post.id]);

    const row = await prisma.integration.findUnique({ where: { id: channel.id } });
    expect(row).toMatchObject({
      name: 'Deleted channel',
      token: '',
      refreshToken: null,
      tokenExpiration: null,
      picture: null,
      profile: null,
      customInstanceDetails: null,
      additionalSettings: '[]',
      rootInternalId: null,
      refreshNeeded: false,
      refreshNeededAt: null,
      metadataRefreshedAt: null,
      metadataWarnedAt: null,
      disabled: true,
    });
    expect(row!.internalId).toMatch(/^deleted_/);
    // An existing deletion date is kept, not moved.
    expect(row!.deletedAt!.getTime()).toBe(retiredAt.getTime());

    const p = await prisma.post.findUnique({ where: { id: post.id } });
    expect(p).toMatchObject({ releaseId: null, releaseURL: null, releaseRefreshedAt: null, error: null, content: 'my own text' });
    expect(p!.deletedAt).not.toBeNull();
    await expect(prisma.errors.count({ where: { postId: post.id } })).resolves.toBe(0);
    await expect(prisma.plugs.count({ where: { integrationId: channel.id } })).resolves.toBe(0);
  });

  it('a placeholder is never picked again by any finder', async () => {
    const org = await makeOrg();
    const channel = await makeChannel(org, { refreshNeeded: true, refreshNeededAt: daysAgo(30), metadataRefreshedAt: daysAgo(60) });
    await repository.purgeIntegration(channel.id, []);
    // Even if something later flips it back to looking flagged and stale.
    await prisma.integration.update({
      where: { id: channel.id },
      data: { deletedAt: null, refreshNeeded: true, refreshNeededAt: daysAgo(30), metadataRefreshedAt: daysAgo(60) },
    });

    const lists = [
      await repository.findPendingPurge(now),
      await repository.findExpiredReconnects(now),
      await repository.findStaleMetadata(now),
      (await repository.findMetadataWarnings(now)).map((r) => r.id),
      (await repository.findFlaggedWithoutWindow()).map((r) => r.id),
      (await repository.findActive()).map((r) => r.id),
      await repository.findOrganizationIntegrationIds(org),
      (await repository.findRequestTargets({ organizationId: org })).map((r) => r.id),
    ];
    for (const list of lists) {
      expect(list).not.toContain(channel.id);
    }
  });

  it('deleteErrorsBefore: YouTube API responses and post error text older than the cutoff only', async () => {
    const org = await makeOrg();
    const channel = await makeChannel(org);
    const linkedin = await makeChannel(org, { providerIdentifier: 'linkedin' });
    const mkPost = (integrationId: string) =>
      prisma.post.create({
        data: { organizationId: org, integrationId, content: 'x', group: randomUUID(), publishDate: now, error: 'api said no' },
      });
    const ytPost = await mkPost(channel.id);
    const liPost = await mkPost(linkedin.id);
    const err = (postId: string, platform: string, createdAt: Date) =>
      prisma.errors.create({ data: { organizationId: org, postId, platform, message: 'm', createdAt } });
    const oldYt = await err(ytPost.id, 'youtube', daysAgo(31));
    const newYt = await err(ytPost.id, 'youtube', daysAgo(1));
    const oldLi = await err(liPost.id, 'linkedin', daysAgo(31));
    await prisma.$executeRaw`UPDATE "Post" SET "updatedAt" = ${daysAgo(31)} WHERE id IN (${ytPost.id}, ${liPost.id})`;

    await repository.deleteErrorsBefore(daysAgo(30));

    const left = (await prisma.errors.findMany({ where: { organizationId: org } })).map((e) => e.id);
    expect(left).not.toContain(oldYt.id);
    expect(left).toEqual(expect.arrayContaining([newYt.id, oldLi.id]));
    expect((await prisma.post.findUnique({ where: { id: ytPost.id } }))!.error).toBeNull();
    expect((await prisma.post.findUnique({ where: { id: liPost.id } }))!.error).toBe('api said no');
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
