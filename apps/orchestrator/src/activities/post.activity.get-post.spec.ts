import 'reflect-metadata';
import { PostActivity } from '@gitroom/orchestrator/activities/post.activity';

// The workflow keeps getPost's result in its Temporal history until the
// publish date: it must carry no channel row (tokens, YouTube name/picture).
describe('PostActivity.getPost', () => {
  const OLD_BILLING = process.env.BILLING_ENABLED;
  beforeAll(() => {
    delete process.env.BILLING_ENABLED;
  });
  afterAll(() => {
    if (OLD_BILLING === undefined) delete process.env.BILLING_ENABLED;
    else process.env.BILLING_ENABLED = OLD_BILLING;
  });

  const build = (post: any) => {
    const postService = { getPostById: jest.fn(async () => post) };
    const activity = new PostActivity(
      postService as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any
    );
    return { activity, postService };
  };

  it('returns only id, state and publishDate, never the channel row', async () => {
    const publishDate = new Date(Date.now() + 40 * 24 * 60 * 60 * 1000);
    const { activity, postService } = build({
      id: 'post-1',
      state: 'QUEUE',
      publishDate,
      content: 'hello',
      deletedAt: null,
      integration: {
        id: 'int-1',
        token: 'SYNTHETIC-access',
        refreshToken: 'SYNTHETIC-refresh',
        name: 'My Channel',
        picture: 'https://yt3.ggpht.com/x',
      },
    });

    const result = await activity.getPost('org-1', 'post-1');

    expect(postService.getPostById).toHaveBeenCalledWith('post-1', 'org-1');
    expect(result).toEqual({ id: 'post-1', state: 'QUEUE', publishDate });
    expect(JSON.stringify(result)).not.toMatch(/SYNTHETIC|My Channel|yt3/);
  });

  it('still returns false for a deleted post', async () => {
    const { activity } = build({ id: 'post-1', deletedAt: new Date() });

    await expect(activity.getPost('org-1', 'post-1')).resolves.toBe(false);
  });
});
