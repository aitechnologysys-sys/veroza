/**
 * One organization can't touch the posts, tags or comments of another, against
 * a real Postgres. Skipped unless DB_E2E_DATABASE_URL points at a throwaway
 * database with the schema pushed (CI does this).
 */
import { EncryptionService } from '@gitroom/nestjs-libraries/services/encryption.service';
import 'reflect-metadata';
// Pulled in through the service's imports; its jsdom ships ESM Jest can't load.
jest.mock('isomorphic-dompurify', () => ({
  __esModule: true,
  default: { sanitize: (html: string) => html, addHook: () => undefined },
}));
import { randomUUID } from 'crypto';
import { PrismaClient } from '@prisma/client';
import { PostsRepository } from '@gitroom/nestjs-libraries/database/prisma/posts/posts.repository';
import { PostsService } from '@gitroom/nestjs-libraries/database/prisma/posts/posts.service';

const DATABASE_URL = process.env.DB_E2E_DATABASE_URL;
const describeDb = DATABASE_URL ? describe : describe.skip;

describeDb('Posts of two organizations (real Postgres)', () => {
  let prisma: PrismaClient;
  let repository: PostsRepository;
  let service: PostsService;

  beforeAll(() => {
    prisma = new PrismaClient({ datasources: { db: { url: DATABASE_URL } } });
    const wrap = { model: prisma } as any;
    repository = new PostsRepository(wrap, wrap, wrap, wrap, wrap, wrap, new EncryptionService());
    service = new (PostsService as any)(repository);
  });

  afterAll(() => prisma.$disconnect());

  const organization = async () => {
    const { id } = await prisma.organization.create({
      data: { name: `e2e-org-${randomUUID()}` },
    });
    const channel = await prisma.integration.create({
      data: {
        internalId: randomUUID(),
        organizationId: id,
        name: 'Bakery',
        providerIdentifier: 'bluesky',
        type: 'social',
        token: 'token',
      },
    });
    const save = async (
      group: string,
      value: { id?: string; content: string }[],
      keepGroup = false
    ) =>
      (
        await repository.createOrUpdatePost(
          'draft',
          id,
          '2100-01-08T17:00:00',
          {
            integration: { id: channel.id },
            group,
            settings: {},
            value: value.map((part) => ({ ...part, image: [] })),
          } as any,
          [],
          'WEB',
          undefined,
          keepGroup
        )
      ).posts;
    return { id, save };
  };

  const stored = (organizationId: string) =>
    prisma.post.findMany({ where: { organizationId }, orderBy: { id: 'asc' } });

  const twoOrganizations = async () => {
    const mine = await organization();
    const theirs = await organization();
    const posts = await theirs.save(randomUUID(), [
      { content: 'Theirs' },
      { content: 'Their second part' },
    ]);
    const before = await stored(theirs.id);
    // Not the group they sent: a save stores the posts under a new one
    return { mine, theirs, group: before[0].group, posts, before };
  };

  it("a save with another organization's post ids makes new posts", async () => {
    const { mine, theirs, posts, before } = await twoOrganizations();

    await mine.save(
      randomUUID(),
      posts.map(({ id }) => ({ id, content: 'Mine' }))
    );

    expect(before).toHaveLength(2);
    expect(await stored(theirs.id)).toEqual(before);
    expect((await stored(mine.id)).map((post) => post.content)).toEqual([
      'Mine',
      'Mine',
    ]);
  });

  it.each([false, true])(
    "a save with another organization's group leaves its posts (keepGroup: %s)",
    async (keepGroup) => {
      const { mine, theirs, group, before } = await twoOrganizations();

      await mine.save(group, [{ content: 'Mine' }], keepGroup);

      expect(await stored(theirs.id)).toEqual(before);
    }
  );

  it('a tag of another organization is not found, and stays as it is', async () => {
    const mine = await organization();
    const theirs = await organization();
    const tag = await prisma.tags.create({
      data: { orgId: theirs.id, name: 'Spring', color: '#112233' },
    });
    const change = { name: 'Summer', color: '#ffffff' };

    await expect(
      service.editTag(tag.id, mine.id, change)
    ).rejects.toMatchObject({ status: 404 });
    await expect(service.deleteTag(tag.id, mine.id)).rejects.toMatchObject({
      status: 404,
    });

    const find = () => prisma.tags.findUnique({ where: { id: tag.id } });
    expect(await find()).toEqual(tag);
    await service.editTag(tag.id, theirs.id, change);
    expect(await find()).toMatchObject(change);
  });

  it('only the organization of a post comments on it with an account', async () => {
    const { mine, theirs, posts } = await twoOrganizations();
    const user = await prisma.user.create({
      data: {
        email: `${randomUUID()}@example.test`,
        providerName: 'LOCAL',
        timezone: 0,
      },
    });
    const comment = (orgId: string) =>
      service.createPublicComment(
        posts[0].id,
        { content: 'Hello' },
        { userId: user.id, orgId },
        '127.0.0.1'
      );

    await expect(comment(mine.id)).rejects.toMatchObject({ status: 403 });
    await comment(theirs.id);

    const comments = await prisma.comments.findMany({
      where: { postId: posts[0].id },
    });
    expect(
      comments.map(({ userId, organizationId }) => [userId, organizationId])
    ).toEqual([[user.id, theirs.id]]);
  });
});
