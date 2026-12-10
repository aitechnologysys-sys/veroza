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
