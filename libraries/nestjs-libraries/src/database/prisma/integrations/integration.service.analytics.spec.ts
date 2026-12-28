// The storage layer's `file-type` dependency is ESM-only and cannot load under
// the unit Jest config; these stand-ins keep it out of the import graph.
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
jest.mock('@gitroom/nestjs-libraries/redis/redis.service', () => ({
  ioRedis: { get: jest.fn(async () => null), set: jest.fn(async () => 'OK') },
}));

import { IntegrationService } from '@gitroom/nestjs-libraries/database/prisma/integrations/integration.service';
import { RefreshToken } from '@gitroom/nestjs-libraries/integrations/social.abstract';

const build = (analytics: jest.Mock) => {
  const repository = {
    getIntegrationById: jest.fn(async () => ({
      id: 'int-1',
      organizationId: 'org-1',
      providerIdentifier: 'pinterest',
      type: 'social',
      internalId: '123',
      token: 'old-access',
      tokenExpiration: new Date(Date.now() + 86400000),
    })),
  };
  const refresh = jest.fn(async () => ({ accessToken: 'new-access' }));
  const service = new IntegrationService(
    repository as any,
    {} as any,
    { getSocialIntegration: () => ({ analytics }) } as any,
    {} as any,
    { refresh } as any,
    {} as any,
    {} as any
  );
  return { service, refresh };
};

const refused = () => new RefreshToken('pinterest', '{}', '{}', 'refused');

describe('IntegrationService.checkAnalytics after a RefreshToken', () => {
  it('refreshes and retries once with the new token', async () => {
    const analytics = jest
      .fn()
      .mockRejectedValueOnce(refused())
      .mockResolvedValueOnce([{ label: 'Impressions', data: [] }]);
    const { service, refresh } = build(analytics);

    const result = await service.checkAnalytics({ id: 'org-1' } as any, 'int-1', '7');

    expect(result).toEqual([{ label: 'Impressions', data: [] }]);
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(analytics).toHaveBeenCalledTimes(2);
    expect(analytics.mock.calls[1][1]).toBe('new-access');
  });

  it('stops after one refresh when the platform still refuses the token', async () => {
    const analytics = jest.fn().mockRejectedValue(refused());
    const { service, refresh } = build(analytics);

    const result = await service.checkAnalytics({ id: 'org-1' } as any, 'int-1', '7');

    expect(result).toEqual([]);
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(analytics).toHaveBeenCalledTimes(2);
  });
});
