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

describe('IntegrationService.refreshTokens (the manual command)', () => {
  it('refreshes through the guarded service and continues past a failing channel', async () => {
    const channels = [{ id: 'a' }, { id: 'b' }];
    const refresh = jest
      .fn()
      .mockRejectedValueOnce(new Error('reconnect failed'))
      .mockResolvedValueOnce({ accessToken: 'new' });
    const log = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    const service = new IntegrationService(
      { needsToBeRefreshed: async () => channels } as any,
      {} as any,
      {} as any,
      {} as any,
      { refresh } as any,
      {} as any,
      {} as any
    );

    await service.refreshTokens();

    expect(refresh.mock.calls).toEqual([[channels[0]], [channels[1]]]);
    expect(log).toHaveBeenCalledTimes(1);
    log.mockRestore();
  });
});
