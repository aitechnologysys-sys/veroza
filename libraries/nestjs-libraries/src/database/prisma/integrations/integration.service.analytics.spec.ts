jest.mock('@gitroom/nestjs-libraries/upload/upload.factory', () => ({
  UploadFactory: { createStorage: () => ({}) },
}));
jest.mock(
  '@gitroom/nestjs-libraries/database/prisma/integrations/integration.repository',
  () => ({ IntegrationRepository: class IntegrationRepository {} })
);
jest.mock(
  '@gitroom/nestjs-libraries/database/prisma/deletion/youtube.data.deletion.service',
  () => ({ YouTubeDataDeletionService: class YouTubeDataDeletionService {} })
);
jest.mock('@gitroom/nestjs-libraries/integrations/refresh.integration.service', () => ({
  RefreshIntegrationService: class RefreshIntegrationService {},
}));
jest.mock('@gitroom/nestjs-libraries/integrations/integration.manager', () => ({
  IntegrationManager: class IntegrationManager {},
}));
const mockGet = jest.fn();
const mockSet = jest.fn();
jest.mock('@gitroom/nestjs-libraries/redis/redis.service', () => ({
  ioRedis: {
    get: (...args: any[]) => mockGet(...args),
    set: (...args: any[]) => mockSet(...args),
  },
}));

import dayjs from 'dayjs';
import { IntegrationService } from '@gitroom/nestjs-libraries/database/prisma/integrations/integration.service';

const views = (...totals: number[]) => [
  {
    label: 'Views',
    data: totals.map((total, i) => ({
      total,
      date: dayjs().subtract(totals.length - 1 - i, 'day').format('YYYY-MM-DD'),
    })),
  },
];

const load = (providerIdentifier: string, analytics: jest.Mock, days = '1') =>
  new IntegrationService(
    {
      getIntegrationById: async () => ({
        type: 'social',
        internalId: 'channel',
        token: 'access',
        tokenExpiration: new Date('2100-01-01'),
        providerIdentifier,
      }),
    } as any,
    {} as any,
    { getSocialIntegration: () => ({ analytics }) } as any,
    {} as any,
    {} as any,
    {} as any,
    {} as any
  ).checkAnalytics({ id: 'org-1' } as any, 'int-1', days);

describe('IntegrationService.checkAnalytics', () => {
  const { NODE_ENV } = process.env;
  beforeEach(() => {
    mockGet.mockReset().mockResolvedValue(null);
    mockSet.mockReset();
  });
  afterEach(() => {
    process.env.NODE_ENV = NODE_ENV;
    delete process.env.YOUTUBE_TREND_ENABLED;
  });

  it.each(['tiktok', 'youtube'])(
    'asks %s once and keeps the answer as it came',
    async (provider) => {
      const analytics = jest.fn().mockResolvedValue(views(1, 2));

      await expect(load(provider, analytics)).resolves.toEqual(views(1, 2));

      expect(analytics.mock.calls).toEqual([['channel', 'access', 1]]);
      expect(mockSet.mock.calls[0].slice(0, 2)).toEqual([
        'integration:org-1:int-1:1',
        JSON.stringify(views(1, 2)),
      ]);
    }
  );

  it.each([
    [undefined, 3600],
    ['production', 3600],
    ['development', 1],
  ])('with NODE_ENV %p it keeps the answer for %i seconds', async (env, seconds) => {
    if (env) {
      process.env.NODE_ENV = env;
    } else {
      delete process.env.NODE_ENV;
    }
    await load('tiktok', jest.fn().mockResolvedValue(views(1, 2)));

    expect(mockSet.mock.calls[0].slice(2)).toEqual(['EX', seconds]);
  });

  it('answers from the cache without asking the provider', async () => {
    mockGet.mockResolvedValue(JSON.stringify(views(1, 2)));
    const analytics = jest.fn();

    await expect(load('youtube', analytics)).resolves.toEqual(views(1, 2));

    expect(analytics).not.toHaveBeenCalled();
  });

  it('with the trend on, one longer call gives the numbers and the trend', async () => {
    process.env.YOUTUBE_TREND_ENABLED = 'true';
    const analytics = jest.fn().mockResolvedValue(views(10, 10, 20, 20));

    const result = await load('youtube', analytics);

    expect(analytics.mock.calls).toEqual([['channel', 'access', 3]]);
    expect(result).toEqual([{ ...views(20, 20)[0], percentageChange: 100 }]);
    expect(mockSet.mock.calls[0][1]).toBe(JSON.stringify(result));
  });

  it('does not remember that a channel gave nothing', async () => {
    await expect(load('youtube', jest.fn().mockResolvedValue([]))).resolves.toEqual([]);

    expect(mockSet).not.toHaveBeenCalled();
  });

  it.each([
    ['90', 90],
    ['100000', 365],
    ['', 7],
    ['soon', 7],
  ])('a request for %p days loads %i', async (date, days) => {
    const analytics = jest.fn().mockResolvedValue([]);
    await load('tiktok', analytics, date);

    expect(analytics.mock.calls[0][2]).toBe(days);
  });
});
