// Every way to sign in hands out the same 30-day cookie.
jest.mock('@gitroom/backend/services/auth/auth.service', () => ({ AuthService: class {} }));
jest.mock('@gitroom/nestjs-libraries/integrations/social/farcaster.provider', () => ({ FarcasterProvider: class {} }));

import { AuthController } from '@gitroom/backend/api/routes/auth.controller';
import { LOGIN_DAYS } from '@gitroom/backend/services/auth/session.token';

const signIn = async (path: 'login' | 'register' | 'activate' | 'oauthExists') => {
  const auth = {
    getOrgFromCookie: () => false,
    routeAuth: async () => ({ jwt: 'the-login', addedOrg: false }),
    activate: async () => 'the-login',
    checkExists: async () => ({ jwt: 'the-login', addedOrg: false }),
  };
  const controller = new AuthController(auth as any, { hasProvider: () => false } as any);
  const response: any = { cookie: jest.fn(), header: jest.fn(), json: jest.fn(), send: jest.fn() };
  response.status = jest.fn(() => response);
  const request: any = { cookies: {}, headers: { 'content-type': 'application/json' } };
  await {
    login: () => controller.login(request, {} as any, response, '', ''),
    register: () => controller.register(request, {} as any, response, '', ''),
    activate: () => controller.activate('code', '', response),
    oauthExists: () => controller.oauthExists(request, 'code', '', '', 'google', response),
  }[path]();

  return response;
};

beforeEach(() => {
  process.env.FRONTEND_URL = 'https://app.example.com';
  delete process.env.NOT_SECURED;
});
afterAll(() => {
  delete process.env.NOT_SECURED;
});

describe.each(['login', 'register', 'activate', 'oauthExists'] as const)('%s', (path) => {
  it('sets a safe cookie for 30 days, and no header', async () => {
    const { cookie, header, status } = await signIn(path);

    expect(status).toHaveBeenCalledWith(200);
    const [name, value, options] = cookie.mock.calls[0];
    expect([name, value]).toEqual(['auth', 'the-login']);
    expect(options).toMatchObject({ secure: true, httpOnly: true, sameSite: 'none' });
    expect(Math.round((options.expires.getTime() - Date.now()) / 864e5)).toBe(LOGIN_DAYS);
    expect(header).not.toHaveBeenCalledWith('auth', expect.anything());
  });

  it('without https the login also travels in a header', async () => {
    process.env.NOT_SECURED = 'true';
    const { header } = await signIn(path);

    expect(header).toHaveBeenCalledWith('auth', 'the-login');
  });
});
