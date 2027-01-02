// What a login answers. The first block passed on the code before two-step
// login existed and must keep passing: nobody without it may notice a change.
import { hashSync } from 'bcrypt';
import { AuthController } from '@gitroom/backend/api/routes/auth.controller';
import { AuthService } from '@gitroom/backend/services/auth/auth.service';
import { AuthService as AuthChecker } from '@gitroom/helpers/auth/auth.service';
import { LOGIN_DAYS, readLogin } from '@gitroom/backend/services/auth/session.token';
import { TwoStepError } from '@gitroom/nestjs-libraries/database/prisma/two-step/two.step.service';

const PASSWORD = 'correct horse';
const saved = { ...process.env };

const setup = (user: any = {}, twoStep: any = {}) => {
  const account = {
    id: 'user-1',
    email: 'dana@studio.com',
    providerName: 'LOCAL',
    activated: true,
    password: hashSync(PASSWORD, 4),
    ...user,
  };
  const addUserToOrg = jest.fn(async () => ({ organizationId: 'org-2' }));
  const response: any = { headers: {}, cookies: {} };
  response.cookie = jest.fn((name, value, options) => {
    response.cookies[name] = { value, options };
  });
  response.header = jest.fn((name, value) => {
    response.headers[name] = value;
  });
  response.status = jest.fn((code) => {
    response.code = code;
    return response;
  });
  response.json = response.send = jest.fn((body) => {
    response.body = body;
  });
  const service = new (AuthService as any)(
    {
      getUserByEmail: async () => ({ ...account }),
      getUserById: async () => ({ ...account }),
    },
    { addUserToOrg },
    { hasProvider: () => true },
    {},
    {
      challengeFor: async (): Promise<string | null> => null,
      readChallenge: (): string | null => null,
      ...twoStep,
    }
  );
  const controller = new AuthController(service, {} as any);

  return { controller, response, addUserToOrg };
};

const login = (body: any = {}) =>
  ({
    provider: 'LOCAL',
    email: 'dana@studio.com',
    password: PASSWORD,
    ...body,
  }) as any;

const invite = () => ({
  cookies: {
    org: AuthChecker.signJWT({
      orgId: 'org-2',
      id: 'invite-1',
      role: 'USER',
      timeLimit: new Date(Date.now() + 60000),
    }),
  },
});

beforeEach(() => {
  process.env.JWT_SECRET = 'test-secret';
  process.env.FRONTEND_URL = 'https://app.postaryx.com';
  delete process.env.NOT_SECURED;
});
afterAll(() => {
  process.env = saved;
});

describe('login without two-step', () => {
  it('signs in with a secure cookie and reloads the page', async () => {
    const { controller, response } = setup();
    await controller.login({} as any, login(), response, '', '');

    expect(response.code).toBe(200);
    expect(response.body).toEqual({ login: true });
    expect(response.headers).toEqual({ reload: 'true' });
    expect(Object.keys(response.cookies)).toEqual(['auth']);
    expect(response.cookies.auth.options).toMatchObject({
      secure: true,
      httpOnly: true,
      sameSite: 'none',
    });
    const payload = AuthChecker.verifyJWT(response.cookies.auth.value) as any;
    expect(payload.id).toBe('user-1');
    expect(payload.password).toBeUndefined();
  });

  it('also sends the login as a header where cookies are not secured', async () => {
    process.env.NOT_SECURED = 'true';
    const { controller, response } = setup();
    await controller.login(invite() as any, login(), response, '', '');

    expect(response.headers.auth).toBe(response.cookies.auth.value);
    expect(response.headers.showorg).toBe('org-2');
  });

  it('joins the team of a valid invite and opens it', async () => {
    const { controller, response, addUserToOrg } = setup();
    await controller.login(invite() as any, login(), response, '', '');

    expect(addUserToOrg).toHaveBeenCalledWith(
      'user-1',
      'invite-1',
      'org-2',
      'USER'
    );
    expect(response.cookies.showorg.value).toBe('org-2');
  });

  it.each([
    ['a wrong password', {}, { password: 'wrong' }, 'Invalid user name or password'],
    ['an inactive account', { activated: false }, {}, 'User is not activated'],
  ])('refuses %s', async (_name, user, body, message) => {
    const { controller, response } = setup(user);
    await controller.login({} as any, login(body), response, '', '');

    expect(response.code).toBe(400);
    expect(response.body).toBe(message);
    expect(response.cookies).toEqual({});
  });
});

describe('login with two-step', () => {
  const withTwoStep = (checkCode = jest.fn(async () => undefined), user: any = {}) => ({
    checkCode,
    ...setup(user, {
      challengeFor: async () => 'the-challenge',
      readChallenge: (challenge: string) => (challenge === 'old' ? null : 'user-1'),
      checkCode,
    }),
  });
  const code = (
    challenge = AuthChecker.signJWT({ purpose: 'two-step', twoStepUserId: 'user-1' })
  ) => ({ challenge, code: '123456' });

  it('a right password gives a challenge, and no login or team', async () => {
    const { controller, response, addUserToOrg } = withTwoStep();
    await controller.login(invite() as any, login(), response, '', '');

    expect(response.code).toBe(200);
    expect(response.body).toEqual({ twoStep: 'the-challenge' });
    expect(response.cookies).toEqual({});
    expect(response.headers).toEqual({});
    expect(addUserToOrg).not.toHaveBeenCalled();
  });

  it('a wrong password does not say that two-step is on', async () => {
    const { controller, response } = withTwoStep();
    await controller.login({} as any, login({ password: 'wrong' }), response, '', '');

    expect(response.body).toBe('Invalid user name or password');
  });

  it('the code finishes the login the same way as before', async () => {
    const { controller, response, checkCode } = withTwoStep();
    await controller.loginWithCode(invite() as any, code(), response);

    expect(checkCode).toHaveBeenCalledWith('user-1', '123456');
    expect(response.body).toEqual({ login: true });
    expect(response.headers).toEqual({ reload: 'true' });
    expect(response.cookies.showorg.value).toBe('org-2');
    const { value, options } = response.cookies.auth;
    expect(AuthChecker.verifyJWT(value)).toMatchObject({ id: 'user-1', purpose: 'login' });
    expect(readLogin(value)).toMatchObject({ id: 'user-1', renew: false });
    expect(Math.round((options.expires.getTime() - Date.now()) / 864e5)).toBe(LOGIN_DAYS);
  });

  it.each([
    ['a wrong code', () => Promise.reject(new TwoStepError('two_step_wrong_code')), {}, undefined, 'two_step_wrong_code'],
    ['an old challenge', async (): Promise<void> => undefined, {}, 'old', 'two_step_expired'],
    ['an account that is no longer active', async (): Promise<void> => undefined, { activated: false }, undefined, 'two_step_expired'],
    ['a login moved to Google meanwhile', async (): Promise<void> => undefined, { providerName: 'GOOGLE' }, undefined, 'two_step_expired'],
    ['a server error, without its details', () => Promise.reject(new Error('db')), {}, undefined, 'two_step_failed'],
  ])('refuses %s', async (_name, check, user, challenge, problem) => {
    const { controller, response } = withTwoStep(jest.fn(check as any) as any, user);
    await controller.loginWithCode({} as any, code(challenge), response);

    expect(response.code).toBe(400);
    expect(response.body).toBe(problem);
    expect(response.cookies).toEqual({});
  });
});
