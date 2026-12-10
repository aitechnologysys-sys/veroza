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

import { IntegrationService } from '@gitroom/nestjs-libraries/database/prisma/integrations/integration.service';

const build = (providerIdentifier: string, youtube: any) => {
  const order: string[] = [];
  const repository = {
    getIntegrationById: jest.fn(async () => ({
      id: 'int-1',
      organizationId: 'org-1',
      providerIdentifier,
      token: 'access',
    })),
    deleteChannel: jest.fn(async () => {
      order.push('softDelete');
      return { id: 'int-1' };
    }),
  };
  const revokeToken = jest.fn(async () => {
    order.push('revokeAccessToken');
  });
  const service = new IntegrationService(
    repository as any,
    {} as any,
    { getSocialIntegration: () => ({ revokeToken }) } as any,
    {} as any,
    {} as any,
    {} as any,
    youtube
  );
  return { service, order, revokeToken };
};

describe('IntegrationService.deleteChannel — YouTube', () => {
  it('retires the row, then deletes all YouTube data via the deletion service', async () => {
    const youtube = {
      deleteYouTubeData: jest.fn(async () => ({ deleted: true, revoked: true })),
    };
    const { service, order, revokeToken } = build('youtube', youtube);

    await expect(service.deleteChannel('org-1', 'int-1')).resolves.toEqual({
      id: 'int-1',
    });

    expect(order).toEqual(['softDelete']);
    expect(youtube.deleteYouTubeData).toHaveBeenCalledWith('int-1', 'disconnect');
    // Revocation is the deletion service's job, with the refresh token.
    expect(revokeToken).not.toHaveBeenCalled();
  });

  it('does not fail the disconnect when the deletion must be retried later', async () => {
    const youtube = {
      deleteYouTubeData: jest.fn(async () => {
        throw new Error('redis down');
      }),
    };
    const { service } = build('youtube', youtube);

    await expect(service.deleteChannel('org-1', 'int-1')).resolves.toEqual({
      id: 'int-1',
    });
  });

  it('keeps the existing path for other providers', async () => {
    const youtube = { deleteYouTubeData: jest.fn() };
    const { service, order } = build('linkedin', youtube);

    await service.deleteChannel('org-1', 'int-1');

    expect(youtube.deleteYouTubeData).not.toHaveBeenCalled();
    expect(order).toEqual(['revokeAccessToken', 'softDelete']);
  });
});

describe('IntegrationService.informAboutRefreshError — YouTube deadline', () => {
  const notify = async (providerIdentifier: string) => {
    const notifications = { inAppNotification: jest.fn(async () => undefined) };
    const service = new IntegrationService(
      {} as any,
      {} as any,
      {} as any,
      notifications as any,
      {} as any,
      {} as any
    );
    await service.informAboutRefreshError('org-1', {
      id: 'int-1',
      providerIdentifier,
    } as any);
    return notifications.inAppNotification.mock.calls[0] as any[];
  };

  it('warns that YouTube data is deleted unless reconnected within 7 days', async () => {
    const [org, , message, sendEmail] = await notify('youtube');

    expect(org).toBe('org-1');
    expect(message).toMatch(/Reconnect this YouTube channel within 7 days/);
    expect(sendEmail).toBe(true);
  });

  it('leaves notices for other providers unchanged', async () => {
    const [, , message] = await notify('linkedin');

    expect(message).not.toMatch(/7 days/);
  });
});
