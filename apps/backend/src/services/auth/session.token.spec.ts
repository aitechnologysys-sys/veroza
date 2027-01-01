import { sign } from 'jsonwebtoken';
import { AuthService } from '@gitroom/helpers/auth/auth.service';
import {
  LOGIN_DAYS,
  OLD_LOGINS_END,
  createActivation,
  createLogin,
  createReset,
  readActivation,
  readLogin,
  readReset,
} from '@gitroom/backend/services/auth/session.token';

const DAY = 24 * 60 * 60 * 1000;
const NOW = new Date('2027-01-10T12:00:00Z').getTime();
const USER = { id: 'u1', email: 'dana@example.com' };
const IAT = NOW / 1000;
const at = (time: number) => jest.setSystemTime(time);

// what the version before this one signed
const oldLogin = () =>
  AuthService.signJWT({ id: 'u1', email: USER.email, providerName: 'LOCAL', activated: true });
const oldActivation = () =>
  AuthService.signJWT({ id: 'u1', email: USER.email, providerName: 'LOCAL', activated: false });
const oldReset = () => AuthService.signJWT({ id: 'u1', expires: '2027-01-10 23:00:00' });
const invite = () =>
  AuthService.signJWT({ id: 'abcde', orgId: 'o1', role: 'USER', timeLimit: '2027-02-01' });

beforeAll(() => {
  process.env.JWT_SECRET = 'test-secret';
});
beforeEach(() => {
  jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate'] });
  at(NOW);
});
afterEach(() => jest.useRealTimers());

describe('login', () => {
  it('carries only the id of the user', () => {
    const payload = AuthService.verifyJWT(createLogin(USER)) as any;

    expect(Object.keys(payload).sort()).toEqual(['exp', 'iat', 'id', 'purpose']);
    expect(readLogin(createLogin(USER))).toEqual({ id: 'u1', iat: IAT, renew: false });
  });

  it('is renewed after a day and ends after 30 days without use', () => {
    const login = createLogin(USER);
    at(NOW + DAY + 1000);
    expect(readLogin(login)).toMatchObject({ renew: true });
    at(NOW + LOGIN_DAYS * DAY - 1000);
    expect(readLogin(login)).toMatchObject({ id: 'u1' });
    at(NOW + LOGIN_DAYS * DAY + 1000);
    expect(readLogin(login)).toBeNull();
  });

  it('from before this version works and is renewed, until the end date', () => {
    const login = oldLogin();
    expect(readLogin(login)).toEqual({ id: 'u1', iat: IAT, renew: true });
    at(OLD_LOGINS_END.getTime() + 1);
    expect(readLogin(login)).toBeNull();
  });

  it.each([
    ['an activation link', () => createActivation(USER)],
    ['a reset link', () => createReset(USER)],
    ['an old activation link', oldActivation],
    ['an old reset link', oldReset],
    ['a team invite', invite],
    ['a bare id', () => AuthService.signJWT({ id: 'u1' })],
  ])('is never %s', (_name, token) => {
    expect(readLogin(token())).toBeNull();
  });
});

describe('activation link', () => {
  it('works, new and old', () => {
    expect(readActivation(createActivation(USER))).toMatchObject({ id: 'u1', email: USER.email });
    expect(readActivation(oldActivation())).toMatchObject({ id: 'u1', email: USER.email });
  });

  it.each([
    ['a login', () => createLogin(USER)],
    ['an old login', oldLogin],
    ['a reset link', () => createReset(USER)],
    ['an old reset link', oldReset],
  ])('is never %s', (_name, token) => {
    expect(readActivation(token())).toBeNull();
  });
});

describe('reset link', () => {
  it('lasts 20 minutes', () => {
    const reset = createReset(USER);
    expect(readReset(reset)).toEqual({ id: 'u1', iat: IAT });
    at(NOW + 21 * 60 * 1000);
    expect(readReset(reset)).toBeNull();
  });

  it('sent just before the release still works', () => {
    const { expires } = AuthService.verifyJWT(createReset(USER)) as any;

    expect(readReset(AuthService.signJWT({ id: 'u1', expires }))).toEqual({
      id: 'u1',
      iat: IAT,
    });
  });

  it.each([
    ['a login', () => createLogin(USER)],
    ['an old login', oldLogin],
    ['an activation link', () => createActivation(USER)],
    ['a team invite', invite],
  ])('is never %s', (_name, token) => {
    expect(readReset(token())).toBeNull();
  });
});

describe.each([
  ['login', 'login', readLogin],
  ['activation link', 'activate', readActivation],
  ['reset link', 'reset', readReset],
])('a broken %s is refused, not an error', (_name, purpose, readToken) => {
  const payload = { id: 'u1', email: USER.email, purpose, expires: '2027-01-10 23:00:00' };

  it.each([
    ['malformed', () => 'not-a-token'],
    ['missing', (): string => undefined],
    ['signed with another secret', () => sign(payload, 'another-secret')],
    ['expired', () => AuthService.signJWT({ ...payload, exp: IAT - 1 })],
  ])('%s', (_kind, token) => {
    expect(readToken(AuthService.signJWT(payload))).toMatchObject({ id: 'u1' });
    expect(readToken(token())).toBeNull();
  });
});
