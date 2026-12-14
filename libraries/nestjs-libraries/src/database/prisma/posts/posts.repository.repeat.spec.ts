import { PostsRepository } from './posts.repository';

/** PostsRepository with every Prisma model call stubbed */
const build = (rows: any[] = []) => {
  const post = {
    findMany: jest.fn(async () => rows),
    findFirst: jest.fn(async () => null),
    upsert: jest.fn(async (args: any) => ({ id: 'post-1', ...args.create })),
    update: jest.fn(async () => ({})),
    updateMany: jest.fn(async () => ({ count: 0 })),
  };
  const model = (name: string, value: any) => ({ model: { [name]: value } });
  const repository = new PostsRepository(
    model('post', post) as any,
    model('popularPosts', {}) as any,
    model('comments', {}) as any,
    model('tags', { findMany: jest.fn(async () => []) }) as any,
    model('tagsPosts', { deleteMany: jest.fn(async () => ({ count: 0 })) }) as any,
    model('errors', {}) as any
  );
  return { repository, post };
};

const save = (repository: PostsRepository, inter?: number) =>
  repository.createOrUpdatePost(
    'schedule',
    'org-1',
    '2027-01-10T10:00:00',
    {
      integration: { id: 'int-1' },
      settings: { __type: 'youtube' },
      value: [{ content: 'hello', image: [] }],
    } as any,
    [],
    'WEB',
    inter
  );

describe('PostsRepository and POSTARYX_ENABLE_REPEAT_POSTS', () => {
  const env = { ...process.env };
  beforeEach(() => {
    delete process.env.POSTARYX_ENABLE_REPEAT_POSTS;
  });
  afterEach(() => {
    process.env = { ...env };
  });

  it('off (unset): a repeat interval is never stored', async () => {
    const { repository, post } = build();
    await save(repository, 7);
    const args = (post.upsert.mock.calls[0] as any[])[0];
    expect(args.create.intervalInDays).toBeNull();
    expect(args.update.intervalInDays).toBeNull();
  });

  it('on: the interval is stored as before', async () => {
    process.env.POSTARYX_ENABLE_REPEAT_POSTS = 'true';
    const { repository, post } = build();
    await save(repository, 7);
    expect((post.upsert.mock.calls[0] as any[])[0].create.intervalInDays).toBe(7);
  });

  describe('calendar', () => {
    // a weekly post first published 1 January 2027
    const repeating = {
      id: 'post-1',
      publishDate: new Date('2027-01-01T10:00:00Z'),
      intervalInDays: 7,
      error: null,
    };
    const range = (startDate: string, endDate: string) => ({
      startDate,
      endDate,
      customer: '',
    });

    it('off: the post shows once, on its own date, with no interval', async () => {
      const { repository } = build([repeating]);
      const january = await repository.getPosts('org-1', range('2027-01-01T00:00:00Z', '2027-01-31T23:59:59Z'));
      expect(january).toHaveLength(1);
      expect(january[0].intervalInDays).toBeNull();
      expect(january[0].publishDate).toEqual(repeating.publishDate);
    });

    it('off: weeks after its date show nothing', async () => {
      const { repository } = build([repeating]);
      const february = await repository.getPosts('org-1', range('2027-02-01T00:00:00Z', '2027-02-28T23:59:59Z'));
      expect(february).toEqual([]);
    });

    it('on: every weekly occurrence in the range is shown, as before', async () => {
      process.env.POSTARYX_ENABLE_REPEAT_POSTS = 'true';
      const { repository } = build([repeating]);
      const january = await repository.getPosts('org-1', range('2027-01-01T00:00:00Z', '2027-01-31T23:59:59Z'));
      expect(january).toHaveLength(5); // 1, 8, 15, 22, 29
    });
  });
});
