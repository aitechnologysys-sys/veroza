import { PostsRepository } from '@gitroom/nestjs-libraries/database/prisma/posts/posts.repository';

// A post published 1 Dec that repeats weekly, and a calendar range that holds
// two of its future occurrences but not the post itself.
const weekly = {
  id: 'p1',
  publishDate: new Date('2026-12-01T10:00:00Z'),
  intervalInDays: 7,
  error: null,
};
const query = { startDate: '2026-12-14T00:00:00Z', endDate: '2026-12-27T23:59:59Z' } as any;

const repositoryReturning = (rows: any[]) => {
  const findMany = jest.fn(async (_args: unknown) => rows);
  const repository = new PostsRepository(
    { model: { post: { findMany } } } as any,
    {} as any,
    {} as any,
    {} as any,
    {} as any,
    {} as any
  );
  return { repository, findMany };
};

describe('PostsRepository.getPosts repeats', () => {
  const saved = process.env.REPEAT_POSTS_ENABLED;
  afterEach(() => {
    if (saved === undefined) delete process.env.REPEAT_POSTS_ENABLED;
    else process.env.REPEAT_POSTS_ENABLED = saved;
  });

  it('no virtual repeats while repeats are off', async () => {
    delete process.env.REPEAT_POSTS_ENABLED;
    const { repository, findMany } = repositoryReturning([]);

    await repository.getPosts('org1', query);

    expect(JSON.stringify(findMany.mock.calls[0])).not.toContain('"intervalInDays":{"not"');
  });

  it('a repeating post found by date shows once while repeats are off', async () => {
    delete process.env.REPEAT_POSTS_ENABLED;
    const { repository } = repositoryReturning([weekly]);

    const posts = await repository.getPosts('org1', query);

    expect(posts.map((p: any) => p.publishDate)).toEqual([weekly.publishDate]);
  });

  it('repeats show as future occurrences while repeats are on', async () => {
    process.env.REPEAT_POSTS_ENABLED = 'true';
    const { repository, findMany } = repositoryReturning([weekly]);

    const posts = await repository.getPosts('org1', query);

    expect(JSON.stringify(findMany.mock.calls[0])).toContain('"intervalInDays":{"not":null}');
    expect(posts.map((p: any) => p.publishDate.toISOString())).toEqual([
      '2026-12-15T10:00:00.000Z',
      '2026-12-22T10:00:00.000Z',
    ]);
  });
});
