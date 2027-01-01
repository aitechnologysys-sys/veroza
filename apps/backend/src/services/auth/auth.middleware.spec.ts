import { AuthMiddleware } from '@gitroom/backend/services/auth/auth.middleware';
import { HttpForbiddenException } from '@gitroom/nestjs-libraries/services/exception.filter';
import { AuthService } from '@gitroom/helpers/auth/auth.service';
import { createActivation, createLogin, readLogin } from '@gitroom/backend/services/auth/session.token';

const DAY = 24 * 60 * 60;
const now = () => Math.floor(Date.now() / 1000);
const USER = { id: 'u1', email: 'dana@example.com', activated: true, sessionsValidAfter: null as Date | null };
const ENDED = { ...USER, sessionsValidAfter: new Date(Date.now() + 1000) };

const loginFrom = (secondsAgo: number) =>
  AuthService.signJWT({ id: 'u1', purpose: 'login', iat: now() - secondsAgo, exp: now() + DAY });

const run = async (request: any, user: any = USER) => {
  const org = { id: 'o1', apiKey: 'key', users: [{ disabled: false, userId: 'customer' }] };
  const middleware = new AuthMiddleware(
    {
      getOrgsByUserId: async () => [org],
      getUserOrg: async () => ({
        user: { id: 'customer', activated: true, sessionsValidAfter: ENDED.sessionsValidAfter },
        organization: org,
      }),
    } as any,
    { getUserById: async () => (user ? { ...user } : null) } as any
  );
  const req = { method: 'GET', headers: {}, cookies: {}, ...request } as any;
  const res = { cookie: jest.fn(), header: jest.fn() } as any;
  const next = jest.fn();
  const error = await middleware.use(req, res, next).then(
    () => null,
    (err) => err
  );

  return { req, res, next, error };
};

const env = { ...process.env };
beforeEach(() => {
  process.env.JWT_SECRET = 'test-secret';
  process.env.FRONTEND_URL = 'https://app.example.com';
  delete process.env.NOT_SECURED;
});
afterAll(() => {
  process.env = env;
});

it.each(['cookies', 'headers'])('a login in the %s works', async (place) => {
  const { req, res, next } = await run({ [place]: { auth: createLogin(USER) } });

  expect(next).toHaveBeenCalledTimes(1);
  expect(req.user.id).toBe('u1');
  expect(res.cookie).not.toHaveBeenCalled();
});

it.each([
  ['ended by signing out everywhere', () => loginFrom(10), ENDED],
  ['made in the same second as signing out everywhere', () => createLogin(USER), ENDED],
  ['from before this version, after signing out everywhere', () =>
    AuthService.signJWT({ id: 'u1', activated: true, providerName: 'LOCAL' }), ENDED],
  ['made from an activation link', () => createActivation(USER), USER],
  ['of a user who is not activated', () => createLogin(USER), { ...USER, activated: false }],
  ['of a deleted user', () => createLogin(USER), null],
])('refuses a login %s', async (_name, token, user) => {
  const { next, error, res } = await run({ cookies: { auth: token() } }, user);

  expect(next).not.toHaveBeenCalled();
  // the exception filter turns this one into a sign-out
  expect(error).toBeInstanceOf(HttpForbiddenException);
  expect(res.cookie).not.toHaveBeenCalled();
});

it('nobody is signed out by the release', async () => {
  const old = AuthService.signJWT({ id: 'u1', activated: true, providerName: 'LOCAL' });
  const { next, res } = await run({ cookies: { auth: old } });

  expect(next).toHaveBeenCalledTimes(1);
  const [name, fresh] = res.cookie.mock.calls[0];
  expect(name).toBe('auth');
  expect(readLogin(fresh)).toMatchObject({ id: 'u1', renew: false });
});

it('a login older than a day gets a fresh cookie, but not when it came as a header', async () => {
  const cookie = await run({ cookies: { auth: loginFrom(DAY + 5) } });
  expect(cookie.res.cookie).toHaveBeenCalledTimes(1);

  const header = await run({ headers: { auth: loginFrom(DAY + 5) }, cookies: { auth: 'other' } });
  expect(header.next).toHaveBeenCalledTimes(1);
  expect(header.res.cookie).not.toHaveBeenCalled();
});

it('a login made after signing out everywhere works', async () => {
  const sessionsValidAfter = new Date(Date.now() - 5000);
  const { next } = await run({ cookies: { auth: createLogin(USER) } }, { ...USER, sessionsValidAfter });

  expect(next).toHaveBeenCalledTimes(1);
});

it('without https the fresh login also travels in a header', async () => {
  process.env.NOT_SECURED = 'true';
  const { res } = await run({ headers: { auth: loginFrom(DAY + 5) } });

  expect(res.header).toHaveBeenCalledWith('auth', expect.any(String));
});

it('an admin viewing as a customer is checked with, and keeps, their own login', async () => {
  const { req, res, next } = await run(
    { cookies: { auth: loginFrom(DAY + 5), impersonate: 'x' } },
    { ...USER, isSuperAdmin: true }
  );

  expect(next).toHaveBeenCalledTimes(1);
  expect(req.user.id).toBe('customer');
  expect(readLogin(res.cookie.mock.calls[0][1])).toMatchObject({ id: 'u1' });
});
