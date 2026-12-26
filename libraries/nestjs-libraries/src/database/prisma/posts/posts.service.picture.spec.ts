import 'reflect-metadata';
// Pulled in through the service's imports; its jsdom ships ESM Jest can't load.
jest.mock('isomorphic-dompurify', () => ({
  __esModule: true,
  default: { sanitize: (html: string) => html, addHook: () => undefined },
}));
import { PostsService } from '@gitroom/nestjs-libraries/database/prisma/posts/posts.service';
import { PostsRepository } from '@gitroom/nestjs-libraries/database/prisma/posts/posts.repository';
import { expandPosts } from '@gitroom/helpers/utils/posts.list.minify';

const query = { startDate: '2026-12-14T00:00:00Z', endDate: '2026-12-27T23:59:59Z' } as any;
const row = { id: 'p1', publishDate: new Date('2026-12-15T10:00:00Z'), error: null as string | null };

const setup = () => {
  const findMany = jest.fn(async ({ select }: any) => [
    { ...row, ...(select.image ? { image: JSON.stringify([{ path: '/bag.png' }]) } : {}) },
  ]);
  const repository = new PostsRepository(
    { model: { post: { findMany } } } as any,
    {} as any,
    {} as any,
    {} as any,
    {} as any,
    {} as any
  );
  const service: PostsService = Object.assign(Object.create(PostsService.prototype), {
    _postRepository: repository,
  });
  return { service, findMany };
};

describe('pictures on calendar posts', () => {
  it('the app calendar gets one picture per post, not the stored media', async () => {
    const { service } = setup();
    const { posts } = expandPosts(await service.getPostsMinified('org1', query));

    expect(posts[0].picture).toBe('/bag.png');
    expect(posts[0]).not.toHaveProperty('image');
  });

  it('the public API and the chat tool keep their shape', async () => {
    const { service, findMany } = setup();
    const posts = await service.getPosts('org1', query);

    expect(posts).toEqual([row]);
    expect(findMany.mock.calls[0][0].select).not.toHaveProperty('image');
  });
});
