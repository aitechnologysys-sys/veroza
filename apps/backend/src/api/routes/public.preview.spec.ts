// Pulls in jsdom, an ESM package Jest can't load.
jest.mock('isomorphic-dompurify', () => ({
  __esModule: true,
  default: { sanitize: (html: string) => html, addHook: () => undefined },
}));
import { PublicController } from '@gitroom/backend/api/routes/public.controller';

describe('PublicController.getPreview', () => {
  it('keeps the ids that link posts in the dashboard out of the public preview', async () => {
    const postsService = {
      getPostsRecursively: jest.fn(async () => [
        {
          id: 'post1',
          content: 'Hello',
          group: 'group1',
          batchId: 'batch1',
          childrenPost: [],
        },
      ]),
    };
    const controller = new PublicController(
      {} as any,
      {} as any,
      postsService as any,
      {} as any,
      {} as any
    );

    const [preview] = await controller.getPreview('post1');

    expect(preview).toMatchObject({ id: 'post1', content: 'Hello' });
    expect(preview).not.toHaveProperty('group');
    expect(preview).not.toHaveProperty('batchId');
  });
});
