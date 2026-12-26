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

import { IntegrationService } from '@gitroom/nestjs-libraries/database/prisma/integrations/integration.service';

const views = (totals: number[], first: number) => [
  {
    label: 'Views',
    data: totals.map((total, i) => ({ total, date: `2026-12-0${first + i}` })),
  },
];

const load = (providerIdentifier: string, analytics: jest.Mock) =>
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
  ).checkAnalytics({ id: 'org-1' } as any, 'int-1', '2');

describe('IntegrationService.checkAnalytics', () => {
  beforeEach(() => {
    mockGet.mockReset().mockResolvedValue(null);
    mockSet.mockReset();
  });

  it('loads other channels once and caches the answer as it came', async () => {
    const analytics = jest.fn().mockResolvedValue(views([1, 2], 3));

    await expect(load('tiktok', analytics)).resolves.toEqual(views([1, 2], 3));

    expect(analytics.mock.calls).toEqual([['channel', 'access', 2]]);
    expect(mockSet.mock.calls[0].slice(0, 2)).toEqual([
      'integration:org-1:int-1:2',
      JSON.stringify(views([1, 2], 3)),
    ]);
  });

  it('answers from the cache without asking the provider', async () => {
    mockGet.mockResolvedValue(JSON.stringify(views([1, 2], 3)));
    const analytics = jest.fn();

    await expect(load('youtube', analytics)).resolves.toEqual(views([1, 2], 3));

    expect(analytics).not.toHaveBeenCalled();
  });

  it('adds the trend for YouTube and caches it too', async () => {
    const analytics = jest.fn(async (_id: string, _token: string, days: number) =>
      days === 2 ? views([20, 20], 3) : views([10, 10, 20, 20], 1)
    );

    const result = await load('youtube', analytics as any);

    expect(analytics.mock.calls.map((call) => call[2])).toEqual([2, 5]);
    expect(result).toEqual([
      { ...views([20, 20], 3)[0], percentageChange: 100 },
    ]);
    expect(mockSet.mock.calls[0][1]).toBe(JSON.stringify(result));
  });

  it('still shows the numbers when the days before cannot be loaded', async () => {
    const analytics = jest
      .fn()
      .mockResolvedValueOnce(views([20, 20], 3))
      .mockRejectedValueOnce(new Error('quota'));

    await expect(load('youtube', analytics)).resolves.toEqual(
      views([20, 20], 3)
    );
  });

  it('does not ask twice when YouTube has nothing', async () => {
    const analytics = jest.fn().mockResolvedValue([]);

    await expect(load('youtube', analytics)).resolves.toEqual([]);

    expect(analytics).toHaveBeenCalledTimes(1);
  });
});
