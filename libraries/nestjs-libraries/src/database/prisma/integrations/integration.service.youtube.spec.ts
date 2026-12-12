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
      retire: jest.fn(async () => undefined),
      deleteYouTubeData: jest.fn(async () => ({ deleted: true, revoked: true })),
    };
    const { service, order, revokeToken } = build('youtube', youtube);

    await expect(service.deleteChannel('org-1', 'int-1')).resolves.toEqual({
      id: 'int-1',
    });

    // Not IntegrationRepository.deleteChannel: it erases the tokens.
    expect(order).toEqual([]);
    expect(youtube.retire).toHaveBeenCalledWith('int-1');
    expect(youtube.deleteYouTubeData).toHaveBeenCalledWith('int-1', 'disconnect');
    // Revocation is the deletion service's job, with the refresh token.
    expect(revokeToken).not.toHaveBeenCalled();
  });

  it('does not fail the disconnect when the deletion must be retried later', async () => {
    const youtube = {
      retire: jest.fn(async () => undefined),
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

describe('IntegrationService.deleteChannel — YouTube, against a stateful row', () => {
  // Regression: the disconnect used to call IntegrationRepository.deleteChannel
  // first, which erases the tokens, so the revoke had nothing to send and the
  // Google grant stayed live. Here both repositories share one row, so the
  // order of real writes is what is tested.
  const { YouTubeDataDeletionService } = jest.requireActual(
    '@gitroom/nestjs-libraries/database/prisma/deletion/youtube.data.deletion.service'
  );

  const setup = () => {
    const row: any = {
      id: 'int-1',
      organizationId: 'org-1',
      providerIdentifier: 'youtube',
      name: 'My Channel',
      internalId: 'UC123',
      token: 'access-token',
      refreshToken: 'refresh-token',
      deletedAt: null,
    };
    const integrationRepository = {
      getIntegrationById: jest.fn(async (org: string, id: string) =>
        org === row.organizationId && id === row.id ? { ...row } : null
      ),
      // Mirrors the real method: scoped to the organization (Prisma throws
      // when no row matches), soft delete that also erases the tokens.
      deleteChannel: jest.fn(async (org: string, id: string) => {
        if (org !== row.organizationId || id !== row.id) {
          throw new Error('Record to update not found.');
        }
        Object.assign(row, { deletedAt: new Date(), token: '', refreshToken: null });
        return { id: row.id };
      }),
    };
    const youtubeRepository = {
      findIntegration: jest.fn(async () => ({ ...row })),
      retire: jest.fn(async () => {
        if (!row.deletedAt) row.deletedAt = new Date();
        return { count: 1 };
      }),
      getPostIds: jest.fn(async () => [] as string[]),
      getVideoRefs: jest.fn(async () => [] as string[]),
      sharesGrantWithLiveChannel: jest.fn(async () => false),
      deleteChatMessagesMentioning: jest.fn(async () => 0),
      purgeIntegration: jest.fn(async () => {
        Object.assign(row, {
          name: 'Deleted channel',
          internalId: 'deleted_abc',
          token: '',
          refreshToken: null,
        });
      }),
    };
    const tokensAtRevoke: any[] = [];
    const revokeToken = jest.fn(async () => {
      tokensAtRevoke.push({ token: row.token, refreshToken: row.refreshToken });
    });
    const deletion = new YouTubeDataDeletionService(
      youtubeRepository as any,
      { getSocialIntegration: () => ({ revokeToken }) } as any,
      { clearIntegrationAnalytics: async () => ({ scanned: 0, deleted: 0, truncated: false }) } as any,
      { stop: async () => ({ stopped: 0, failed: 0 }) } as any
    );
    jest.spyOn((deletion as any)._logger, 'log').mockImplementation(() => undefined);
    const service = new IntegrationService(
      integrationRepository as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      deletion
    );
    return { row, service, revokeToken, tokensAtRevoke, integrationRepository };
  };

  it('revokes with the refresh token while it is still stored, then erases the tokens', async () => {
    const { row, service, revokeToken, tokensAtRevoke, integrationRepository } = setup();

    await expect(service.deleteChannel('org-1', 'int-1')).resolves.toEqual({ id: 'int-1' });

    expect(revokeToken).toHaveBeenCalledTimes(1);
    expect(revokeToken).toHaveBeenCalledWith('refresh-token');
    // The tokens were still in the row when Google was asked to revoke...
    expect(tokensAtRevoke).toEqual([
      { token: 'access-token', refreshToken: 'refresh-token' },
    ]);
    // ...and are gone afterwards.
    expect(row).toMatchObject({ token: '', refreshToken: null, name: 'Deleted channel' });
    expect(row.deletedAt).toBeInstanceOf(Date);
    expect(integrationRepository.deleteChannel).not.toHaveBeenCalled();
  });

  it('refuses a channel of another organization', async () => {
    const { row, service, revokeToken } = setup();

    await service.deleteChannel('org-2', 'int-1').catch(() => undefined);

    expect(revokeToken).not.toHaveBeenCalled();
    expect(row.deletedAt).toBeNull();
    expect(row.refreshToken).toBe('refresh-token');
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

describe('IntegrationService.createOrUpdateIntegration — channel images', () => {
  const setup = () => {
    const repository = { createOrUpdateIntegration: jest.fn(async () => ({ id: 'row-1' })) };
    const service = new IntegrationService(
      repository as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any
    );
    const storage = { uploadSimple: jest.fn(async () => 'https://app.example/uploads/copy.jpg') };
    (service as any).storage = storage;
    return { service, repository, storage };
  };
  const connect = (service: IntegrationService, provider: string) =>
    service.createOrUpdateIntegration(
      undefined,
      false,
      'org-1',
      'Channel',
      'https://yt3.ggpht.com/pic=s88',
      'social',
      'UC1',
      provider,
      'token'
    );

  it('keeps Google\'s URL for YouTube: nothing is copied into our storage', async () => {
    const { service, repository, storage } = setup();

    await connect(service, 'youtube');

    expect(storage.uploadSimple).not.toHaveBeenCalled();
    expect((repository.createOrUpdateIntegration.mock.calls[0] as any[])[4]).toBe(
      'https://yt3.ggpht.com/pic=s88'
    );
  });

  it('still copies the picture for other providers, as upstream does', async () => {
    const { service, storage } = setup();

    await connect(service, 'linkedin');

    expect(storage.uploadSimple).toHaveBeenCalledWith('https://yt3.ggpht.com/pic=s88');
  });
});

describe('IntegrationService.saveProviderPage — channel details refreshed', () => {
  const setup = (providerIdentifier: string) => {
    const repository = {
      getIntegrationById: jest.fn(async () => ({
        id: 'int-1',
        organizationId: 'org-1',
        providerIdentifier,
        token: 'access',
        inBetweenSteps: true,
      })),
      checkForDeletedOnceAndUpdate: jest.fn(async () => undefined),
      updateIntegration: jest.fn(async () => ({})),
    };
    const manager = {
      getSocialIntegration: () => ({
        fetchPageInformation: jest.fn(async () => ({
          id: 'UC123',
          name: 'My Channel',
          picture: 'https://yt3.ggpht.com/x',
          access_token: 'access',
          username: '@my',
        })),
      }),
    };
    const service = new IntegrationService(
      repository as any,
      {} as any,
      manager as any,
      {} as any,
      {} as any,
      {} as any
    );
    jest.spyOn(service, 'checkForDeletedOnceAndUpdate').mockResolvedValue(undefined as any);
    return { service, repository };
  };

  it('stamps metadataRefreshedAt and clears the day-17 warning for YouTube (connect and reconnect)', async () => {
    const { service, repository } = setup('youtube');

    await service.saveProviderPage('org-1', 'int-1', { id: 'UC123' });

    const [, params] = repository.updateIntegration.mock.calls[0] as any[];
    expect(params.metadataRefreshedAt).toBeInstanceOf(Date);
    expect(params.metadataWarnedAt).toBeNull();
  });

  it('leaves other providers alone', async () => {
    const { service, repository } = setup('facebook');

    await service.saveProviderPage('org-1', 'int-1', { id: 'page-1' });

    const [, params] = repository.updateIntegration.mock.calls[0] as any[];
    expect(params).not.toHaveProperty('metadataRefreshedAt');
    expect(params).not.toHaveProperty('metadataWarnedAt');
  });
});
