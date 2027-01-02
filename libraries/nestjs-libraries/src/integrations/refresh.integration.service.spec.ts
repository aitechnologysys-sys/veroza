/**
 * Regression tests for the line between an automatic token refresh and an
 * interactive OAuth reauthorization.
 *
 * Instagram via Facebook has no refresh grant: the stored page token can only
 * be replaced by a fresh authorization. The service used to call
 * `refreshToken()` anyway, which for that provider is a stub returning an
 * empty access token — a request spent to fail, and a failure indistinguishable
 * from a genuine refresh error.
 *
 * `canRefreshToken = false` makes the distinction explicit: the exchange is
 * skipped and the channel is flagged so the UI offers "reconnect". That
 * matters beyond tidiness — on 2026-10-21 a malformed Instagram credential
 * never set `refreshNeeded`, so no reconnect button appeared and the only
 * visible route was delete-and-re-add, which randomises the old row's
 * internalId and detaches its post history.
 */
// The service only needs these as DI tokens. Their real modules pull in the
// storage layer, whose `file-type` dependency is ESM-only and cannot load
// under this Jest config, which stopped the whole suite from running.
jest.mock(
  '@gitroom/nestjs-libraries/database/prisma/integrations/integration.service',
  () => ({ IntegrationService: class IntegrationService {} })
);
jest.mock(
  '@gitroom/nestjs-libraries/database/prisma/deletion/youtube.data.deletion.service',
  () => ({ YouTubeDataDeletionService: class YouTubeDataDeletionService {} })
);
jest.mock('@gitroom/nestjs-libraries/integrations/integration.manager', () => ({
  IntegrationManager: class IntegrationManager {},
}));

// The wait for a concurrent refresh sleeps between reads; don't make tests wait.
jest.mock('@gitroom/helpers/utils/timer', () => ({
  timer: jest.fn(async () => undefined),
}));

import { RefreshIntegrationService } from '@gitroom/nestjs-libraries/integrations/refresh.integration.service';

const INTEGRATION = {
  id: 'row-1',
  organizationId: 'org-1',
  internalId: '17841400000000001',
  providerIdentifier: 'instagram',
  name: 'Example',
  picture: '',
  refreshToken: 'SYNTHETIC-stored-refresh-token',
} as any;

const buildService = (provider: any) => {
  const integrationService = {
    // true = this attempt flagged the channel (see integration.repository)
    refreshNeeded: jest.fn(async () => true),
    // no concurrent refresh stored newer tokens
    getIntegrationById: jest.fn(async () => INTEGRATION),
    informAboutRefreshError: jest.fn(async () => undefined),
    disconnectChannel: jest.fn(async () => undefined),
    createOrUpdateIntegration: jest.fn(async () => ({ id: 'row-1' })),
  };

  const service = new RefreshIntegrationService(
    { getSocialIntegration: () => provider } as any,
    integrationService as any,
    {} as any
  );

  return { service, integrationService };
};

const refreshableProvider = () => ({
  identifier: 'threads',
  canRefreshToken: true,
  oneTimeToken: false,
  refreshToken: jest.fn(async () => ({
    accessToken: 'SYNTHETIC-fresh-token',
    refreshToken: 'SYNTHETIC-fresh-refresh',
    expiresIn: 5184000,
    id: '1',
    name: 'Example',
    picture: '',
    username: 'example',
  })),
});

const nonRefreshableProvider = () => ({
  identifier: 'instagram',
  canRefreshToken: false,
  oneTimeToken: false,
  // Present but must never be called.
  refreshToken: jest.fn(async () => ({
    accessToken: '',
    refreshToken: '',
    expiresIn: 0,
    id: '',
    name: '',
    picture: '',
    username: '',
  })),
});

describe('refresh — providers that cannot refresh', () => {
  it('never attempts an exchange', async () => {
    const provider = nonRefreshableProvider();
    const { service } = buildService(provider);

    await service.refresh(INTEGRATION);

    expect(provider.refreshToken).not.toHaveBeenCalled();
  });

  it('flags the channel so the UI offers a reconnect', async () => {
    const provider = nonRefreshableProvider();
    const { service, integrationService } = buildService(provider);

    await service.refresh(INTEGRATION);

    expect(integrationService.refreshNeeded).toHaveBeenCalledWith(
      'org-1',
      'row-1'
    );
    // Upstream dropped the extra disconnectChannel call (it only set the same
    // refreshNeeded flag and sent a second, cause-less email); nothing is
    // deleted or disabled.
    expect(integrationService.disconnectChannel).not.toHaveBeenCalled();
  });

  it('tells the user, and returns false rather than a broken credential', async () => {
    const provider = nonRefreshableProvider();
    const { service, integrationService } = buildService(provider);

    const result = await service.refresh(INTEGRATION);

    expect(result).toBe(false);
    expect(integrationService.informAboutRefreshError).toHaveBeenCalled();
  });

  it('never writes a credential when it cannot refresh', async () => {
    const provider = nonRefreshableProvider();
    const { service, integrationService } = buildService(provider);

    await service.refresh(INTEGRATION);

    expect(integrationService.createOrUpdateIntegration).not.toHaveBeenCalled();
  });
});

describe('refresh — providers that can refresh', () => {
  it('still performs the exchange', async () => {
    const provider = refreshableProvider();
    const { service } = buildService(provider);

    await service.refresh(INTEGRATION);

    expect(provider.refreshToken).toHaveBeenCalledWith(
      'SYNTHETIC-stored-refresh-token'
    );
  });

  it('does not flag the channel for reconnection on success', async () => {
    const provider = refreshableProvider();
    const { service, integrationService } = buildService(provider);

    await service.refresh(INTEGRATION);

    expect(integrationService.refreshNeeded).not.toHaveBeenCalled();
    expect(integrationService.disconnectChannel).not.toHaveBeenCalled();
  });

  it('persists the refreshed credential', async () => {
    const provider = refreshableProvider();
    const { service, integrationService } = buildService(provider);

    await service.refresh(INTEGRATION);

    expect(integrationService.createOrUpdateIntegration).toHaveBeenCalled();
    const args = integrationService.createOrUpdateIntegration.mock
      .calls[0] as any[];
    // internalId is preserved, so the upsert lands on the existing row.
    expect(args[6]).toBe('17841400000000001');
    // no picture, or it is uploaded again before the tokens are saved
    expect(args[4]).toBeUndefined();
  });

  it('falls back to reconnection when the exchange yields nothing', async () => {
    const provider = {
      ...refreshableProvider(),
      refreshToken: jest.fn(async () => ({ accessToken: '' } as any)),
    };
    const { service, integrationService } = buildService(provider);

    const result = await service.refresh(INTEGRATION);

    expect(result).toBe(false);
    expect(integrationService.refreshNeeded).toHaveBeenCalled();
  });

  it('treats a thrown exchange as a failed refresh, not a crash', async () => {
    const provider = {
      ...refreshableProvider(),
      refreshToken: jest.fn(async () => {
        throw new Error('upstream exploded');
      }),
    };
    const { service, integrationService } = buildService(provider);

    await expect(service.refresh(INTEGRATION)).resolves.toBe(false);
    expect(integrationService.refreshNeeded).toHaveBeenCalled();
  });
});

describe('default capability', () => {
  it('assumes a provider can refresh unless it says otherwise', async () => {
    // Guards against the flag silently disabling refresh everywhere.
    const provider = { ...refreshableProvider() } as any;
    delete provider.canRefreshToken;
    const { service } = buildService(provider);

    await service.refresh(INTEGRATION);

    expect(provider.refreshToken).toHaveBeenCalled();
  });
});

// TikTok from 31 Jan 2027: a refresh returns a new refresh token and the old
// one stops working.
describe('RefreshIntegrationService — refresh token rotation', () => {
  const HOUR = 3600 * 1000;

  const build = () => {
    const row: any = {
      ...INTEGRATION,
      providerIdentifier: 'tiktok',
      token: 'access-0',
      refreshToken: 'refresh-0',
      tokenExpiration: new Date(Date.now() - HOUR),
    };
    let valid = 'refresh-0';
    let count = 0;
    const provider = {
      identifier: 'tiktok',
      refreshToken: jest.fn(async (token: string) => {
        if (token !== valid) {
          throw new Error('invalid_grant');
        }
        count++;
        valid = `refresh-${count}`;
        return {
          accessToken: `access-${count}`,
          refreshToken: valid,
          expiresIn: 82800,
          id: '1',
          name: '',
          username: '',
        };
      }),
    };
    const integrationService = {
      getIntegrationById: jest.fn(async () => ({ ...row })),
      refreshNeeded: jest.fn(async () => true),
      informAboutRefreshError: jest.fn(async () => undefined),
      createOrUpdateIntegration: jest.fn(async (...args: any[]) => {
        row.token = args[8];
        row.refreshToken = args[9];
        row.tokenExpiration = new Date(Date.now() + args[10] * 1000);
      }),
    };
    const service = new RefreshIntegrationService(
      { getSocialIntegration: () => provider } as any,
      integrationService as any,
      {} as any
    );
    const expectNotFlagged = () => {
      expect(integrationService.refreshNeeded).not.toHaveBeenCalled();
      expect(integrationService.informAboutRefreshError).not.toHaveBeenCalled();
    };
    return { service, provider, integrationService, row, expectNotFlagged };
  };

  it('gives both of two simultaneous refreshes the new tokens and flags nothing', async () => {
    const { service, provider, row, expectNotFlagged } = build();

    const results = await Promise.all([
      service.refresh({ ...row }),
      service.refresh({ ...row }),
    ]);

    // both reached TikTok with the same refresh token; the second was refused
    expect(provider.refreshToken.mock.calls).toEqual([
      ['refresh-0'],
      ['refresh-0'],
    ]);
    for (const result of results) {
      expect(result).toMatchObject({
        accessToken: 'access-1',
        refreshToken: 'refresh-1',
      });
    }
    expect(row.refreshToken).toBe('refresh-1');
    expectNotFlagged();
  });

  it('reuses tokens that were refreshed after the caller read the channel', async () => {
    const { service, provider, row, expectNotFlagged } = build();
    const copy = { ...row };
    await service.refresh(copy);

    await expect(service.refresh(copy)).resolves.toMatchObject({
      accessToken: 'access-1',
    });

    expect(provider.refreshToken).toHaveBeenCalledTimes(1);
    expectNotFlagged();
  });

  it('refreshes an old copy of the channel with the stored refresh token', async () => {
    const { service, provider, row, expectNotFlagged } = build();
    // what the post workflow does: only the access token is updated on its copy
    const copy = { ...row };
    const first: any = await service.refresh(copy);
    copy.token = first.accessToken;
    row.tokenExpiration = new Date(Date.now() - HOUR);

    await expect(service.refresh(copy)).resolves.toMatchObject({
      accessToken: 'access-2',
    });

    expect(provider.refreshToken).toHaveBeenLastCalledWith('refresh-1');
    expectNotFlagged();
  });

  it('does not reuse newer stored tokens that have already expired', async () => {
    const { service, provider, row, expectNotFlagged } = build();
    const copy = { ...row };
    await service.refresh(copy);
    row.tokenExpiration = new Date(Date.now() - HOUR);

    await expect(service.refresh(copy)).resolves.toMatchObject({
      accessToken: 'access-2',
    });

    expect(provider.refreshToken).toHaveBeenLastCalledWith('refresh-1');
    expectNotFlagged();
  });

  it("never uses another channel's refresh token after the row was re-picked", async () => {
    const { service, provider, row } = build();
    const copy = { ...row };
    row.internalId = 'another-channel';
    row.token = 'another-access';
    row.refreshToken = 'another-refresh';

    await service.refresh(copy);

    expect(provider.refreshToken.mock.calls).toEqual([['refresh-0']]);
  });

  it('still flags the channel and notifies once when the refresh token is dead', async () => {
    const { service, integrationService, row } = build();
    row.refreshToken = 'revoked';

    await expect(service.refresh({ ...row })).resolves.toBe(false);

    expect(integrationService.refreshNeeded).toHaveBeenCalledTimes(1);
    expect(integrationService.informAboutRefreshError).toHaveBeenCalledTimes(1);
  });
});

describe('RefreshIntegrationService — YouTube refused grants', () => {
  const YT = {
    ...INTEGRATION,
    providerIdentifier: 'youtube',
    internalId: 'UC123',
  };

  const youtubeProvider = (refreshToken: jest.Mock) => ({
    identifier: 'youtube',
    oneTimeToken: false,
    refreshToken,
  });

  const build = (provider: any, _unused: unknown, stored: any = YT) => {
    const integrationService = {
      refreshNeeded: jest.fn(async () => true),
      getIntegrationById: jest.fn(async () => stored),
      informAboutRefreshError: jest.fn(async () => undefined),
      createOrUpdateIntegration: jest.fn(async () => ({ id: 'row-1' })),
    };
    const service = new RefreshIntegrationService(
      { getSocialIntegration: () => provider } as any,
      integrationService as any,
      {} as any
    );
    return { service, integrationService };
  };

  const invalidGrant = () =>
    Object.assign(new Error('invalid_grant'), {
      response: { data: { error: 'invalid_grant' } },
    });

  it('flags for reconnect on invalid_grant and deletes nothing: revoked and expired look the same', async () => {
    const { service, integrationService } = build(
      youtubeProvider(jest.fn(async () => Promise.reject(invalidGrant()))),
      undefined
    );

    await expect(service.refresh(YT)).resolves.toBe(false);

    expect(integrationService.refreshNeeded).toHaveBeenCalledWith('org-1', 'row-1');
    expect(integrationService.informAboutRefreshError).toHaveBeenCalledTimes(1);
  });

  it('flags for reconnect on a transient failure too', async () => {
    const { service, integrationService } = build(
      youtubeProvider(jest.fn(async () => Promise.reject(new Error('ETIMEDOUT')))),
      undefined
    );

    await expect(service.refresh(YT)).resolves.toBe(false);

    expect(integrationService.refreshNeeded).toHaveBeenCalledWith('org-1', 'row-1');
  });

  it('does not write tokens back onto a channel deleted mid-refresh', async () => {
    const refresh = jest.fn(async () => ({
      accessToken: 'new',
      refreshToken: 'r',
      expiresIn: 3600,
      id: '1',
      name: 'n',
      picture: '',
      username: '',
    }));
    const { service, integrationService } = build(youtubeProvider(refresh), false, {
      ...YT,
      internalId: 'deleted_abc',
      deletedAt: new Date(),
    });

    await expect(service.refresh(YT)).resolves.toBe(false);

    expect(integrationService.createOrUpdateIntegration).not.toHaveBeenCalled();
  });
});

describe('RefreshIntegrationService.setBetweenSteps — YouTube', () => {
  const build = (flagged = true) => {
    const integrationService = {
      refreshNeeded: jest.fn(async () => flagged),
      setBetweenRefreshSteps: jest.fn(async () => undefined),
      informAboutRefreshError: jest.fn(async () => undefined),
    };
    const service = new RefreshIntegrationService(
      {} as any,
      integrationService as any,
      {} as any
    );
    return { service, integrationService };
  };

  const picked = {
    ...INTEGRATION,
    providerIdentifier: 'youtube',
    internalId: 'UCoP5h8Sb8eGq7MdRK7n6VmA',
    rootInternalId: '100840906769332787019',
  } as any;

  it('flags a picked channel for reconnect instead of putting it back in the picker', async () => {
    const { service, integrationService } = build();

    await service.setBetweenSteps(picked, 'quotaExceeded');

    expect(integrationService.setBetweenRefreshSteps).not.toHaveBeenCalled();
    expect(integrationService.refreshNeeded).toHaveBeenCalledWith('org-1', picked.id);
    expect(integrationService.informAboutRefreshError).toHaveBeenCalledWith(
      'org-1',
      picked,
      'quotaExceeded'
    );
  });

  it('does not notify again when the channel was already flagged', async () => {
    const { service, integrationService } = build(false);

    await service.setBetweenSteps(picked, 'quotaExceeded');

    expect(integrationService.informAboutRefreshError).not.toHaveBeenCalled();
  });

  it('treats a legacy row with no rootInternalId as picked', async () => {
    const { service, integrationService } = build();

    await service.setBetweenSteps({ ...picked, rootInternalId: null }, '');

    expect(integrationService.setBetweenRefreshSteps).not.toHaveBeenCalled();
    expect(integrationService.refreshNeeded).toHaveBeenCalled();
  });

  it('keeps the picker state for a row on which no channel was picked yet', async () => {
    const { service, integrationService } = build();
    const neverPicked = { ...picked, internalId: picked.rootInternalId };

    await service.setBetweenSteps(neverPicked, '');

    expect(integrationService.setBetweenRefreshSteps).toHaveBeenCalledWith(neverPicked.id);
    expect(integrationService.refreshNeeded).not.toHaveBeenCalled();
  });

  it('leaves other providers on the picker path', async () => {
    const { service, integrationService } = build();
    const page = { ...picked, providerIdentifier: 'facebook' };

    await service.setBetweenSteps(page, '');

    expect(integrationService.setBetweenRefreshSteps).toHaveBeenCalledWith(page.id);
    expect(integrationService.refreshNeeded).not.toHaveBeenCalled();
  });
});
