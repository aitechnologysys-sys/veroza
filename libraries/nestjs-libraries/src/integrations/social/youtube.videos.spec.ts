/**
 * existingVideoIds feeds the daily refresh of stored YouTube video IDs: what
 * it returns is kept, the rest is cleared. So it must batch within the API's
 * 50-ID limit and must throw, not return [], when YouTube fails.
 */
import 'reflect-metadata';
import { google } from 'googleapis';
import { YoutubeProvider } from '@gitroom/nestjs-libraries/integrations/social/youtube.provider';

describe('YoutubeProvider.existingVideoIds', () => {
  afterEach(() => jest.restoreAllMocks());

  const stubVideosList = (impl: (params: any) => Promise<any>) => {
    const list = jest.fn(impl);
    jest.spyOn(google, 'youtube').mockReturnValue({ videos: { list } } as any);
    return list;
  };

  it('asks for 50 IDs at a time and returns the ones YouTube knows', async () => {
    const ids = Array.from({ length: 120 }, (_, i) => `vid${i}`);
    const list = stubVideosList(async ({ id }) => ({
      data: { items: id.filter((v: string) => v !== 'vid7').map((v: string) => ({ id: v })) },
    }));

    const found = await new YoutubeProvider().existingVideoIds('token', ids);

    expect(list).toHaveBeenCalledTimes(3);
    expect(list.mock.calls.map((c: any[]) => c[0].id.length)).toEqual([50, 50, 20]);
    expect(list.mock.calls[0][0].part).toEqual(['id']);
    expect(found).toHaveLength(119);
    expect(found).not.toContain('vid7');
  });

  it('throws when YouTube fails, so nothing is read as deleted', async () => {
    stubVideosList(async () => {
      throw Object.assign(new Error('quotaExceeded'), { status: 403 });
    });

    await expect(new YoutubeProvider().existingVideoIds('token', ['a'])).rejects.toThrow(
      'quotaExceeded'
    );
  });

  it('treats a response without items as none found', async () => {
    stubVideosList(async () => ({ data: {} }));

    await expect(new YoutubeProvider().existingVideoIds('token', ['a'])).resolves.toEqual([]);
  });
});
