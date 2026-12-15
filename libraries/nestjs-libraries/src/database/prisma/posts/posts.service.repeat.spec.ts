import 'reflect-metadata';
// Pulled in through the service's imports; its jsdom ships ESM Jest can't load.
jest.mock('isomorphic-dompurify', () => ({
  __esModule: true,
  default: { sanitize: (html: string) => html, addHook: () => undefined },
}));
import { PostsService } from '@gitroom/nestjs-libraries/database/prisma/posts/posts.service';

describe('PostsService.createPost repeat interval', () => {
  const saved = process.env.REPEAT_POSTS_ENABLED;
  afterEach(() => {
    if (saved === undefined) delete process.env.REPEAT_POSTS_ENABLED;
    else process.env.REPEAT_POSTS_ENABLED = saved;
  });

  const save = async () => {
    const repository = { createOrUpdatePost: jest.fn(async () => ({ posts: [] })) };
    const service = new PostsService(
      repository as any,
      { getSocialIntegration: () => undefined } as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any
    );
    await service.createPost(
      'org1',
      {
        type: 'update',
        date: '2026-12-20T10:00:00',
        shortLink: false,
        tags: [],
        inter: 7,
        posts: [{ integration: { id: 'int1' }, value: [{ content: 'hi', image: [] }], settings: {} }],
      } as any,
      'MANUAL' as any
    );
    // createOrUpdatePost(type, orgId, date, post, tags, creationMethod, inter, ...)
    return (repository.createOrUpdatePost.mock.calls[0] as unknown[])[6];
  };

  it('repeat interval is dropped while repeats are off', async () => {
    delete process.env.REPEAT_POSTS_ENABLED;
    expect(await save()).toBeUndefined();
  });

  it('repeat interval is kept while repeats are on', async () => {
    process.env.REPEAT_POSTS_ENABLED = 'true';
    expect(await save()).toBe(7);
  });
});
