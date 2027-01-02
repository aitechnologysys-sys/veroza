jest.mock('@gitroom/nestjs-libraries/newsletter/newsletter.service', () => ({
  NewsletterService: { register: jest.fn() },
}));
jest.mock('@gitroom/backend/services/auth/providers/providers.manager', () => ({ AuthProviderManager: class {} }));

import { AuthService } from '@gitroom/backend/services/auth/auth.service';
import { AuthService as Tokens } from '@gitroom/helpers/auth/auth.service';
import { CreateOrgUserDto } from '@gitroom/nestjs-libraries/dtos/auth/create.org.user.dto';
import { createActivation, createLogin, readActivation, readLogin } from '@gitroom/backend/services/auth/session.token';

const build = (overrides: any = {}) => {
  const user: any = {
    id: 'u1',
    email: 'dana@example.com',
    providerName: 'LOCAL',
    password: Tokens.hashPassword('right'),
    activated: true,
    sessionsValidAfter: null,
    ...overrides,
  };
  const users = {
    getUserByEmail: jest.fn(async () => ({ ...user })),
    getUserByProvider: jest.fn(async () => ({ ...user })),
    getUserById: jest.fn(async () => ({ ...user })),
    activateUser: jest.fn(async () => (user.activated = true)),
    updatePassword: jest.fn(async () => {
      user.sessionsValidAfter = new Date(Date.now() + 1000);
      return { ...user };
    }),
  };
  const send = jest.fn(async (..._args: any[]) => undefined);
  const organizations = {
    addUserToOrg: jest.fn(async () => ({ organizationId: 'o2' })),
    createOrgAndUser: async () => ({ users: [{ user: { ...user } }] }),
  };
  const service = new AuthService(users as any, organizations as any, { sendEmailSync: send } as any, {
    getProvider: () => ({ getToken: async () => 'token', getUser: async () => ({ id: 'google-1' }) }),
  } as any, { challengeFor: async (): Promise<string | null> => null } as any);
  const linkFrom = () => send.mock.calls[0][2].match(/auth\/[a-z]+\/([^"]+)"/)[1];

  return { service, organizations, users, send, linkFrom, user };
};

beforeAll(() => {
  process.env.JWT_SECRET = 'test-secret';
});

it('signing in gives a login', async () => {
  const { service } = build();
  const { jwt } = await service.routeAuth('LOCAL' as any, { email: 'dana@example.com', password: 'right' } as any, '', '');

  expect(readLogin(jwt)).toMatchObject({ id: 'u1' });
});

it.each([
  ['with a token', (service: AuthService, invite: any) =>
    service.routeAuth('GOOGLE' as any, { providerToken: 'token' } as any, '', '', invite)],
  ['with a code', (service: AuthService, invite: any) =>
    service.checkExists('GOOGLE', 'code', undefined, 'state', 'state', invite)],
])('signing in through Google %s gives a login and joins the team that invited', async (_name, signIn) => {
  const { service, organizations } = build();
  const invite = service.getOrgFromCookie(
    Tokens.signJWT({ id: 'abcde', orgId: 'o2', role: 'USER', timeLimit: new Date(Date.now() + 60000) })
  );
  const { jwt } = await signIn(service, invite);

  expect(readLogin(jwt)).toMatchObject({ id: 'u1' });
  expect(organizations.addUserToOrg).toHaveBeenCalledWith('u1', 'abcde', 'o2', 'USER');
});

it('signing up mails a link that activates, but is not a login', async () => {
  const { service, users, linkFrom } = build({ activated: false });
  users.getUserByEmail.mockResolvedValueOnce(null);
  const body = Object.assign(new CreateOrgUserDto(), { email: 'dana@example.com', password: 'right' });
  const { jwt } = await service.routeAuth('LOCAL' as any, body, '', '');

  expect(readLogin(jwt)).toMatchObject({ id: 'u1' });
  expect(readLogin(linkFrom())).toBeNull();
  expect(readActivation(linkFrom())).toMatchObject({ id: 'u1' });
});

it('the resent activation link signs in once', async () => {
  const { service, linkFrom, users } = build({ activated: false });
  await service.resendActivationEmail('dana@example.com');
  const login = await service.activate(linkFrom(), '');

  expect(readLogin(login as string)).toMatchObject({ id: 'u1' });
  expect(users.activateUser).toHaveBeenCalledWith('u1');
  await expect(service.activate(linkFrom(), '')).resolves.toBe(false);
});

it('a login does not activate', async () => {
  const { service, users } = build({ activated: false });

  await expect(service.activate(createLogin({ id: 'u1' }), '')).resolves.toBe(false);
  expect(users.activateUser).not.toHaveBeenCalled();
});

it('an activation link of a user who is gone does nothing', async () => {
  const { service, users } = build({ activated: false });
  users.getUserByEmail.mockResolvedValueOnce(null);

  await expect(
    service.activate(createActivation({ id: 'u1', email: 'dana@example.com' }), '')
  ).resolves.toBe(false);
});

it('an activation link does nothing when its email now belongs to another account', async () => {
  const { service, users } = build({ activated: false, id: 'other' });

  await expect(
    service.activate(createActivation({ id: 'u1', email: 'dana@example.com' }), '')
  ).resolves.toBe(false);
  expect(users.activateUser).not.toHaveBeenCalled();
});

it('a reset link works once', async () => {
  const { service, linkFrom, users } = build();
  await service.forgot('dana@example.com');
  const body = { token: linkFrom(), password: 'new-password' } as any;

  expect(await service.forgotReturn(body)).toBeTruthy();
  expect(await service.forgotReturn(body)).toBe(false);
  expect(users.updatePassword).toHaveBeenCalledTimes(1);
});

it('a login does not reset a password', async () => {
  const { service, users } = build();
  const token = createLogin({ id: 'u1' });

  expect(await service.forgotReturn({ token, password: 'new-password' } as any)).toBe(false);
  expect(users.updatePassword).not.toHaveBeenCalled();
});

it.each([
  ['malformed', () => 'not-a-token'],
  ['badly signed', () => `${createActivation({ id: 'u1', email: 'dana@example.com' })}x`],
])('a %s link does nothing, without an error', async (_name, link) => {
  const { service, users } = build({ activated: false });
  const token = link();

  await expect(service.activate(token, '')).resolves.toBe(false);
  await expect(service.forgotReturn({ token, password: 'new-password' } as any)).resolves.toBe(false);
  expect(users.activateUser).not.toHaveBeenCalled();
  expect(users.updatePassword).not.toHaveBeenCalled();
});
