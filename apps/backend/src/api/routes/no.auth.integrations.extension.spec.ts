// The browser extension sends fresh login cookies every day, even after the channel was disconnected elsewhere.
jest.mock('@gitroom/nestjs-libraries/redis/redis.service', () => ({
  ioRedis: { get: jest.fn(), set: jest.fn(), del: jest.fn() },
}));

import { NoAuthIntegrationsController } from '@gitroom/backend/api/routes/no.auth.integrations.controller';
import { AuthService } from '@gitroom/helpers/auth/auth.service';

const CHANNEL = {
  id: 'row-1',
  name: 'Example',
  internalId: 'skool-1',
  providerIdentifier: 'skool',
};

const refresh = (deletedAt: Date | null) => {
  const createOrUpdateIntegration = jest.fn(async () => ({ id: 'row-1' }));
  const controller = new NoAuthIntegrationsController(
    {
      getSocialIntegration: () => ({
        isChromeExtension: true,
        authenticate: async () => ({
          id: CHANNEL.internalId,
          accessToken: 'SYNTHETIC-access',
          expiresIn: 100,
        }),
      }),
    } as any,
    {
      getIntegrationById: async () => ({ ...CHANNEL, deletedAt }),
      createOrUpdateIntegration,
    } as any,
    {} as any,
    {} as any
  );
  jest.spyOn(AuthService, 'verifyJWT').mockReturnValue({
    integrationId: CHANNEL.id,
    organizationId: 'org-1',
    internalId: CHANNEL.internalId,
    provider: CHANNEL.providerIdentifier,
  } as any);
  jest.spyOn(AuthService, 'fixedEncryption').mockReturnValue('encrypted');

  return {
    createOrUpdateIntegration,
    result: controller.extensionRefreshCookies({ jwt: 'signed', cookies: 'e30=' } as any),
  };
};

afterEach(() => jest.restoreAllMocks());

it('keeps a connected channel signed in', async () => {
  const { result, createOrUpdateIntegration } = refresh(null);

  await expect(result).resolves.toEqual({ success: true });
  expect(createOrUpdateIntegration).toHaveBeenCalledTimes(1);
});

it('never brings back a disconnected channel', async () => {
  const { result, createOrUpdateIntegration } = refresh(new Date());

  await expect(result).rejects.toMatchObject({ status: 404 });
  expect(createOrUpdateIntegration).not.toHaveBeenCalled();
});
