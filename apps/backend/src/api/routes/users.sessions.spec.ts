// Pulled in through the controller's imports; its jsdom ships ESM Jest can't load.
jest.mock('isomorphic-dompurify', () => ({
  __esModule: true,
  default: { sanitize: (html: string) => html, addHook: () => undefined },
}));
import { UsersController } from '@gitroom/backend/api/routes/users.controller';
import { EnterpriseController } from '@gitroom/backend/api/routes/enterprise.controller';
import { PublicController } from '@gitroom/backend/api/routes/public.controller';
import { NoAuthIntegrationsController } from '@gitroom/backend/api/routes/no.auth.integrations.controller';
import { AuthService } from '@gitroom/helpers/auth/auth.service';

const call = async (request: any) => {
  const endAllSessions = jest.fn(async () => undefined);
  const controller = Object.create(UsersController.prototype);
  controller._userService = { endAllSessions };
  const response = {
    header: jest.fn(),
    cookie: jest.fn(),
    status: jest.fn(() => ({ send: jest.fn() })),
  };
  const error = await controller
    .logoutEverywhere({ id: 'u1' }, { cookies: {}, headers: {}, ...request }, response)
    .then(
      (): null => null,
      (err: any) => err
    );

  return { endAllSessions, response, error };
};

beforeAll(() => {
  process.env.JWT_SECRET = 'test-secret';
  process.env.FRONTEND_URL = 'https://app.example.com';
});

it('ends every login of the user, this one too', async () => {
  const { endAllSessions, response } = await call({});

  expect(endAllSessions).toHaveBeenCalledWith('u1');
  expect(response.cookie).toHaveBeenCalledWith('auth', '', expect.objectContaining({ maxAge: -1 }));
});

it.each(['cookies', 'headers'])('is refused while an admin views as a customer (%s)', async (place) => {
  const { endAllSessions, error } = await call({ [place]: { impersonate: 'x' } });

  expect(error.getStatus()).toBe(400);
  expect(endAllSessions).not.toHaveBeenCalled();
});

it('a login is never an enterprise token', () => {
  const controller = Object.create(EnterpriseController.prototype);
  const token = AuthService.signJWT({ id: 'u1', purpose: 'login' });

  expect(() => controller.verifyEnterpriseToken(token)).toThrow('Invalid enterprise token');
});

// The tokens below have every field the route needs, so only the purpose can refuse them.
it('a login never changes a subscription', async () => {
  const modifySubscriptionByOrg = jest.fn(async () => undefined);
  const controller = Object.create(PublicController.prototype);
  controller._subscriptionService = { modifySubscriptionByOrg };
  const fields = { orgId: 'o1', billing: 'PRO' };
  const modify = (payload: object) => controller.modifySubscription(AuthService.signJWT(payload));

  await expect(modify({ ...fields, purpose: 'login' })).resolves.toEqual({ success: false });
  expect(modifySubscriptionByOrg).not.toHaveBeenCalled();
  await expect(modify(fields)).resolves.toEqual({ success: true });
});

it('a login never refreshes a channel from the extension', async () => {
  const getIntegrationById = jest.fn(async (): Promise<null> => null);
  const controller = Object.create(NoAuthIntegrationsController.prototype);
  controller._integrationService = { getIntegrationById };
  const fields = { integrationId: 'i1', organizationId: 'o1', internalId: 'x1', provider: 'skool' };
  const refresh = (payload: object) =>
    controller.extensionRefreshCookies({ jwt: AuthService.signJWT(payload), cookies: '' });

  await expect(refresh({ ...fields, purpose: 'login' })).rejects.toMatchObject({ status: 400 });
  expect(getIntegrationById).not.toHaveBeenCalled();
  // without a purpose it gets as far as looking for the channel
  await expect(refresh(fields)).rejects.toMatchObject({ status: 404 });
});
