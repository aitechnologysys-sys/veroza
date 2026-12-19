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

  describe('YouTube is left out of RSS auto post', () => {
    const run = async (selected: { id: string }[]) => {
      const postsService = {
        findFreeDateTime: jest.fn().mockResolvedValue('2026-12-20T10:00:00'),
        createPost: jest.fn().mockResolvedValue([]),
      };
      const repository = {
        getAutopost: jest.fn().mockResolvedValue({
          active: true,
          url: 'https://example.com/feed',
          organizationId: 'org_1',
          integrations: JSON.stringify(selected),
          generateContent: false,
          addPicture: false,
          content: 'New on the blog',
        }),
        updateUrl: jest.fn().mockResolvedValue(undefined),
      };
      const integrationService = {
        getIntegrationsList: jest.fn().mockResolvedValue([
          { id: 'yt', organizationId: 'org_1', providerIdentifier: 'youtube' },
          { id: 'x', organizationId: 'org_1', providerIdentifier: 'x' },
        ]),
      };
      const service = new AutopostService(repository as any, {} as any, integrationService as any, postsService as any);
      jest.spyOn(service, 'loadXML').mockResolvedValue({ success: true, url: 'https://example.com/a' } as any);

      await service.startAutopost('ap_1');
      return postsService.createPost.mock.calls.map((call) =>
        call[1].posts.map((p: { integration: { id: string } }) => p.integration.id)
      );
    };

    it('a feed sent to every channel makes no YouTube draft', async () => {
      expect(await run([])).toEqual([['x']]);
    });

    it('a feed sent only to YouTube makes no draft', async () => {
      expect(await run([{ id: 'yt' }])).toEqual([]);
    });
  });
});
