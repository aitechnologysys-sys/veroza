import { PostsRepository } from '@gitroom/nestjs-libraries/database/prisma/posts/posts.repository';

const setup = () => {
  const post = {
    findFirst: jest.fn(async (_args: any) => null),
    upsert: jest.fn(async (_args: any) => ({ id: 'saved' })),
    updateMany: jest.fn(async (_args: any) => ({ count: 0 })),
  };
  const tags = { update: jest.fn(async (_args: any) => ({})) };
  const tagsPosts = { deleteMany: jest.fn(async (_args: any) => ({})) };
  const prisma = { model: { post, tags, tagsPosts } } as any;
  const repository = new PostsRepository(
    prisma,
    prisma,
    prisma,
    prisma,
    prisma,
    prisma
  );
  const save = (keepGroup: boolean) =>
    repository.createOrUpdatePost(
      'draft',
      'org1',
      '2027-01-08T17:00:00',
      {
        integration: { id: 'channel1' },
        group: 'group1',
        settings: {},
        value: [{ id: 'post1', content: 'Hello', image: [] }],
      } as any,
      [],
      'WEB',
      undefined,
      keepGroup
    );
  return { repository, post, tags, save };
};

describe('PostsRepository ownership', () => {
  it('saves over a post only when it belongs to the organization', async () => {
    const { post, save } = setup();

    await save(false);

    expect(post.upsert.mock.calls[0][0].where).toEqual({
      id: 'post1',
      organizationId: 'org1',
    });
  });

  it.each([false, true])(
    'replaces only the posts of its own organization in a group (keepGroup: %s)',
    async (keepGroup) => {
      const { post, save } = setup();

      await save(keepGroup);

      expect(post.updateMany).toHaveBeenCalledTimes(1);
      expect(post.updateMany.mock.calls[0][0].where).toMatchObject({
        organizationId: 'org1',
        group: 'group1',
      });
      for (const [args] of post.findFirst.mock.calls) {
        expect(args.where.organizationId).toBe('org1');
      }
    }
  );

  it('edits a tag only when it belongs to the organization', async () => {
    const { repository, tags } = setup();

    await repository.editTag('tag1', 'org1', { name: 'New', color: '#fff' } as any);

    expect(tags.update.mock.calls[0][0].where).toEqual({
      id: 'tag1',
      orgId: 'org1',
    });
  });
});
