/**
 * Which posts the hourly sweep may publish, against a real Postgres.
 * Skipped unless DB_E2E_DATABASE_URL points at a throwaway database with the
 * schema pushed (CI does this; locally see the test-local skill).
 */
import { randomUUID } from 'crypto';
import { PrismaClient, State } from '@prisma/client';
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
