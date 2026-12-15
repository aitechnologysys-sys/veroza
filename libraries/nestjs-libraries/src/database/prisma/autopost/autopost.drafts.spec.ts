// RSS Auto Post stays on while publishing automation is off, because it only
// creates drafts the user reviews and publishes in the editor.
import 'reflect-metadata';
// Pulled in through PostsService; its jsdom ships ESM Jest can't load.
jest.mock('isomorphic-dompurify', () => ({
  __esModule: true,
  default: { sanitize: (html: string) => html, addHook: () => undefined },
}));
import { AutopostService } from '@gitroom/nestjs-libraries/database/prisma/autopost/autopost.service';

describe('RSS auto post', () => {
  it('RSS auto post only creates drafts', async () => {
    const postsService = {
      findFreeDateTime: jest.fn().mockResolvedValue('2026-12-20T10:00:00'),
      createPost: jest.fn().mockResolvedValue([]),
    };
    const service = new AutopostService({} as any, {} as any, {} as any, postsService as any);

    await service.schedulePost({
      integrations: [{ id: 'int_1', organizationId: 'org_1', providerIdentifier: 'youtube' }],
      description: 'New on the blog',
      load: { url: 'https://example.com/a', description: '', date: '' },
      image: '',
    } as any);

    expect(postsService.createPost).toHaveBeenCalledWith(
      'org_1',
      expect.objectContaining({ type: 'draft' }),
      'AUTOPOST'
    );
  });
});
