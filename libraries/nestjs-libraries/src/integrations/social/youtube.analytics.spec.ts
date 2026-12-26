import 'reflect-metadata';
import { google } from 'googleapis';
import { YoutubeProvider } from '@gitroom/nestjs-libraries/integrations/social/youtube.provider';

const COLUMNS = [
  'day',
  'views',
  'estimatedMinutesWatched',
  'averageViewDuration',
  'averageViewPercentage',
  'subscribersGained',
  'likes',
  'subscribersLost',
];

describe('YoutubeProvider.analytics', () => {
  afterEach(() => jest.restoreAllMocks());

  const load = async () => {
    jest.spyOn(google, 'youtubeAnalytics').mockReturnValue({
      reports: {
        query: async () => ({
          data: {
            columnHeaders: COLUMNS.map((name) => ({ name })),
            rows: [['2026-12-01', 9, 20, 134, 46, 3, 5, 1]],
          },
        }),
      },
    } as any);
    return new YoutubeProvider().analytics('channel', 'token', 7);
  };

  it('says that the view duration is an average of seconds', async () => {
    const metrics = await load();
    const averages = metrics.filter(({ average }) => average);

    expect(averages.map(({ label, unit }) => [label, unit])).toEqual([
      ['Average View Duration', 'seconds'],
      ['Average View Percentage', undefined],
    ]);
    expect(averages[0].data).toEqual([{ total: 134, date: '2026-12-01' }]);
  });

  it('says that only lost subscribers are better when they drop', async () => {
    const metrics = await load();

    expect(
      metrics.filter((m) => m.lowerIsBetter).map(({ label }) => label)
    ).toEqual(['Subscribers Lost']);
  });
});
