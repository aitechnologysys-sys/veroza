// The challenge between password and code must never open the app by itself.
jest.mock('@gitroom/nestjs-libraries/chat/mastra.service', () => ({
  MastraService: class MastraService {},
}));

import { AuthService } from '@gitroom/helpers/auth/auth.service';
import { AuthMiddleware } from '@gitroom/backend/services/auth/auth.middleware';
import {
  createActivation,
  createLogin,
  createReset,
  readActivation,
  readLogin,
  readReset,
} from '@gitroom/backend/services/auth/session.token';
import { TwoStepService } from '@gitroom/nestjs-libraries/database/prisma/two-step/two.step.service';

const saved = process.env.JWT_SECRET;
beforeAll(() => {
  process.env.JWT_SECRET = 'test-secret';
});
afterAll(() => {
  process.env.JWT_SECRET = saved;
});

const enter = async (auth: string) => {
  const next = jest.fn();
  const middleware = new AuthMiddleware(
    {
      getOrgsByUserId: async () => [{ id: 'org-1', apiKey: 'k', users: [{}] }],
    } as any,
    { getUserById: async () => ({ id: 'u1', activated: true }) } as any
  );
  await middleware.use({ method: 'GET', headers: { auth }, cookies: {} } as any, {} as any, next);
  return next;
};

const service = new TwoStepService(
  { find: async () => ({ enabledAt: new Date(), backupCodes: [] as string[] }) } as any,
  {} as any
);

it('lets a login in, and refuses a challenge', async () => {
  expect(await enter(createLogin({ id: 'u1' }))).toHaveBeenCalled();
  await expect(
    enter((await service.challengeFor('u1'))!)
  ).rejects.toBeTruthy();
});

it('a challenge is never a login, an activation link or a reset link', async () => {
  const challenge = (await service.challengeFor('u1'))!;

  expect(service.readChallenge(challenge)).toBe('u1');
  expect(readLogin(challenge)).toBeNull();
  expect(readActivation(challenge)).toBeNull();
  expect(readReset(challenge)).toBeNull();
});

it.each([
  ['a login', () => createLogin({ id: 'u1' })],
  ['an activation link', () => createActivation({ id: 'u1', email: 'dana@example.com' })],
  ['a reset link', () => createReset({ id: 'u1' })],
  ['a login from before tokens had a purpose', () => AuthService.signJWT({ id: 'u1', activated: true })],
])('%s is never a challenge', (_name, token) => {
  expect(service.readChallenge(token())).toBeNull();
});
