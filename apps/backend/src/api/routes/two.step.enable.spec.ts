// Turning two-step on ends every other login and keeps this browser in: the
// real controller, session token, repository update and login check together.
jest.mock('@gitroom/nestjs-libraries/chat/mastra.service', () => ({
  MastraService: class MastraService {},
}));

import { Logger } from '@nestjs/common';
import { TwoStepController } from '@gitroom/backend/api/routes/two.step.controller';
import { AuthMiddleware } from '@gitroom/backend/services/auth/auth.middleware';
import { createLogin } from '@gitroom/backend/services/auth/session.token';
import { AuthService } from '@gitroom/helpers/auth/auth.service';
import { TwoStepError } from '@gitroom/nestjs-libraries/database/prisma/two-step/two.step.service';
import { UsersRepository } from '@gitroom/nestjs-libraries/database/prisma/users/users.repository';

const CODES = { backupCodes: ['AAAA-BBBB-CCCC'] };
const SECOND = new Date('2027-01-10T12:00:00.000Z').getTime();
const DAY = 24 * 60 * 60;

const build = () => {
  const row: any = { id: 'u1', activated: true, sessionsValidAfter: null };
  const update = jest.fn(async ({ data }: any) => ({ ...Object.assign(row, data) }));
  const users = new UsersRepository({ model: { user: { update } } } as any, {} as any);
  const enable = jest.fn(async () => CODES);
  const controller = new TwoStepController({ enable } as any, users as any);
  const middleware = new AuthMiddleware(
    { getOrgsByUserId: async () => [{ id: 'o1', apiKey: 'k', users: [{}] }] } as any,
    { getUserById: async () => ({ ...row }) } as any
  );
  const response = () => ({ cookie: jest.fn(), header: jest.fn() }) as any;
  const enter = async (request: any, res = response()) => {
    const next = jest.fn();
    await middleware
      .use({ method: 'GET', headers: {}, cookies: {}, ...request } as any, res, next)
      .catch(() => undefined);
    return next.mock.calls.length === 1;
  };
  const works = (auth: string) => enter({ cookies: { auth } });
  const turnOn = (res: any, req: any = { headers: {}, cookies: {} }) =>
    controller.enable({ id: 'u1' } as any, req, { code: '123456' }, res);
  // a browser keeps the last one
  const loginIn = (res: any): string => res.cookie.mock.calls.at(-1)[1];

  return { users, update, enable, response, enter, works, turnOn, loginIn };
};

const env = { ...process.env };
beforeEach(() => {
  process.env.JWT_SECRET = 'test-secret';
  process.env.FRONTEND_URL = 'https://app.example.com';
  delete process.env.NOT_SECURED;
  jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate'] }).setSystemTime(SECOND);
});
afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});
afterAll(() => {
  process.env = env;
});

it.each([0, 500, 999])('at %i ms in the second: others are out, this browser is in at once', async (ms) => {
  const { works, enter, turnOn, loginIn, response } = build();
  const older = createLogin({ id: 'u1' });
  jest.setSystemTime(SECOND + 60_000 + ms);
  const sameSecond = createLogin({ id: 'u1' });
  expect([await works(older), await works(sameSecond)]).toEqual([true, true]);

  const res = response();
  await expect(turnOn(res)).resolves.toEqual({ ...CODES, othersSignedOut: true });
  const fresh = loginIn(res);

  expect([await works(older), await works(sameSecond)]).toEqual([false, false]);
  expect(await works(createLogin({ id: 'u1' }))).toBe(false);
  expect(await works(fresh)).toBe(true);
  expect(await enter({ headers: { auth: fresh } })).toBe(true);

  jest.setSystemTime(SECOND + 29 * DAY * 1000);
  expect([await works(older), await works(fresh)]).toEqual([false, true]);
});

it.each([
  ['sign out everywhere', (users: UsersRepository) => users.endAllSessions('u1')],
  ['a password reset', (users: UsersRepository) => users.updatePassword('u1', 'new')],
])('%s ends the kept login too, also in the same second', async (_name, end) => {
  const { users, works, turnOn, loginIn, response } = build();
  const res = response();
  await turnOn(res);
  expect(await works(loginIn(res))).toBe(true);

  jest.setSystemTime(SECOND + 5);
  await end(users);

  expect(await works(loginIn(res))).toBe(false);
});

it('wins over the daily renewal in the same answer', async () => {
  const { enter, works, turnOn, loginIn, response } = build();
  const iat = SECOND / 1000 - 2 * DAY;
  const auth = AuthService.signJWT({ id: 'u1', purpose: 'login', iat, exp: iat + 30 * DAY });
  const res = response();
  await enter({ cookies: { auth } }, res);
  await turnOn(res);

  expect(res.cookie).toHaveBeenCalledTimes(2);
  expect(await works(loginIn(res))).toBe(true);
});

it('without https the new login also travels in a header', async () => {
  process.env.NOT_SECURED = 'true';
  const { turnOn, loginIn, response } = build();
  const res = response();
  await turnOn(res);

  expect(res.header).toHaveBeenCalledWith('auth', loginIn(res));
});

it('still gives the backup codes when the logins could not be ended', async () => {
  jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
  const { update, works, turnOn, response } = build();
  const login = createLogin({ id: 'u1' });
  update.mockRejectedValueOnce(new Error('database down'));
  const res = response();

  await expect(turnOn(res)).resolves.toEqual({ ...CODES, othersSignedOut: false });
  expect(res.cookie).not.toHaveBeenCalled();
  expect(await works(login)).toBe(true);
});

it('still gives the backup codes when the cookie could not be set', async () => {
  jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
  const { turnOn, response } = build();
  const res = response();
  res.cookie.mockImplementation(() => {
    throw new Error('no cookie');
  });

  await expect(turnOn(res)).resolves.toMatchObject(CODES);
});

it('signs nobody out after a wrong code, or while an admin views as a customer', async () => {
  const { enable, update, turnOn, response } = build();
  const res = response();
  enable.mockRejectedValueOnce(new TwoStepError('two_step_wrong_code'));

  await expect(turnOn(res)).rejects.toMatchObject({ status: 400, message: 'two_step_wrong_code' });
  await expect(turnOn(res, { headers: {}, cookies: { impersonate: 'x' } })).rejects.toMatchObject({ status: 400 });
  expect(update).not.toHaveBeenCalled();
  expect(res.cookie).not.toHaveBeenCalled();
});
