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
      {} as any,
      {
        prepareSave: async (_org: string, _post: any, { type }: any) => ({ saveAs: type }),
        save: async (_org: string, _save: any, write: any) => ({ posts: await write() }),
      } as any,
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

describe('PostsService.generatePostsDraft', () => {
  it('AI drafts are made for every channel except YouTube', async () => {
    const integrationService = {
      getIntegrationsList: jest.fn(async () => [
        { id: 'yt', providerIdentifier: 'youtube', disabled: false },
        { id: 'x', providerIdentifier: 'x', disabled: false },
      ]),
    };
    const service = new PostsService(
      {} as any,
      {} as any,
      integrationService as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any
    );
    const createPost = jest.spyOn(service, 'createPost').mockResolvedValue([]);

    await service.generatePostsDraft('org1', {
      week: 1,
      year: 2099,
      url: 'https://example.com',
      posts: [{ list: [{ post: 'hello' }] }],
    } as any);

    const channels = createPost.mock.calls.map((call) => call[1].posts[0].integration.id);
    expect(channels).toEqual(['x']);
  });
});
