/**
 * Which posts the hourly sweep may publish, against a real Postgres.
 * Skipped unless DB_E2E_DATABASE_URL points at a throwaway database with the
 * schema pushed (CI does this; locally see the test-local skill).
 */
import { randomUUID } from 'crypto';
import { PostApprovalStatus, PrismaClient, State } from '@prisma/client';
import { PostsRepository } from '@gitroom/nestjs-libraries/database/prisma/posts/posts.repository';

const DATABASE_URL = process.env.DB_E2E_DATABASE_URL;
const describeDb = DATABASE_URL ? describe : describe.skip;

const HOUR = 60 * 60 * 1000;

describeDb('Hourly sweep for missed posts (real Postgres)', () => {
  let prisma: PrismaClient;
  let repository: PostsRepository;

  beforeAll(() => {
    prisma = new PrismaClient({ datasources: { db: { url: DATABASE_URL } } });
    const wrap = { model: prisma } as any;
    repository = new PostsRepository(wrap, wrap, wrap, wrap, wrap, wrap);
  });

  afterAll(() => prisma.$disconnect());

  it('returns missed scheduled posts and no drafts', async () => {
    const organization = await prisma.organization.create({
      data: { name: `e2e-org-${randomUUID()}` },
    });
    const integration = await prisma.integration.create({
      data: {
        internalId: randomUUID(),
        organizationId: organization.id,
        name: 'Bakery',
        providerIdentifier: 'bluesky',
        type: 'social',
        token: 'token',
      },
    });
    const missedPost = (state: State) =>
      prisma.post.create({
        data: {
          state,
          publishDate: new Date(Date.now() - HOUR),
          organizationId: organization.id,
          integrationId: integration.id,
          content: 'Hello',
          group: randomUUID(),
        },
      });
    const scheduled = await missedPost('QUEUE');
    await missedPost('DRAFT');

    const found = await repository.searchForMissingThreeHoursPosts();

    expect(
      found
        .filter((post) => post.organizationId === organization.id)
        .map((post) => post.id)
    ).toEqual([scheduled.id]);
  });
});

describeDb('Posts that need the client (real Postgres)', () => {
  let prisma: PrismaClient;
  let repository: PostsRepository;

  beforeAll(() => {
    prisma = new PrismaClient({ datasources: { db: { url: DATABASE_URL } } });
    const wrap = { model: prisma } as any;
    repository = new PostsRepository(wrap, wrap, wrap, wrap, wrap, wrap);
  });

  afterAll(() => prisma.$disconnect());

  const createOrganization = async () => {
    const { id } = await prisma.organization.create({
      data: { name: `e2e-org-${randomUUID()}` },
    });
    const integration = await prisma.integration.create({
      data: {
        internalId: randomUUID(),
        organizationId: id,
        name: 'Bakery',
        providerIdentifier: 'bluesky',
        type: 'social',
        token: 'token',
      },
    });
    const post = (
      content: string,
      hours: number,
      status?: PostApprovalStatus,
      more = {}
    ) =>
      prisma.post.create({
        data: {
          state: 'DRAFT',
          publishDate: new Date(Date.now() + hours * HOUR),
          organizationId: id,
          integrationId: integration.id,
          content,
          group: randomUUID(),
          ...(status && {
            approval: {
              create: {
                organizationId: id,
                status,
                version: 2,
                fingerprint: 'f',
              },
            },
          }),
          ...more,
        },
      });
    return { id, post };
  };

  it('lists the asked drafts of this organization only, old ones first', async () => {
    const mine = await createOrganization();
    const other = await createOrganization();
    await mine.post('waiting', 24, 'WAITING');
    await mine.post('missed', -400, 'MISSED');
    const changes = await mine.post('changes', 48, 'CHANGES');
    await mine.post('approved', 24, 'APPROVED');
    await mine.post('never asked', 24);
    await mine.post('deleted', 24, 'WAITING', { deletedAt: new Date() });
    await other.post('of someone else', 24, 'WAITING');
    const { id } = await prisma.postApproval.findFirstOrThrow({
      where: { postId: changes.id },
    });
    for (const [note, hours] of [['old wish', 2], ['Saturday only?', 1]] as const) {
      await prisma.postApprovalEvent.create({
        data: {
          approvalId: id,
          type: 'CHANGES',
          note,
          version: 2,
          createdAt: new Date(Date.now() - hours * HOUR),
        } as any,
      });
    }

    const list = await repository.getPostsList(mine.id, {
      state: 'needs-client',
    } as any);

    expect(list.posts.map((post) => [post.content, post.approval])).toEqual([
      ['missed', { status: 'MISSED', version: 2, token: expect.any(String), note: null }],
      ['waiting', { status: 'WAITING', version: 2, token: expect.any(String), note: null }],
      ['changes', { status: 'CHANGES', version: 2, token: expect.any(String), note: 'Saturday only?' }],
    ]);
    expect(list.total).toBe(3);
  });
});
