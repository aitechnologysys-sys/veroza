// The challenge between password and code must never open the app by itself.
jest.mock('@gitroom/nestjs-libraries/chat/mastra.service', () => ({
  MastraService: class MastraService {},
}));

import { AuthService } from '@gitroom/helpers/auth/auth.service';
import { AuthMiddleware } from '@gitroom/backend/services/auth/auth.middleware';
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

it('lets a login in, and refuses a challenge', async () => {
  const service = new TwoStepService(
    { find: async () => ({ enabledAt: new Date(), backupCodes: [] as string[] }) } as any,
    {} as any
  );

  expect(await enter(AuthService.signJWT({ id: 'u1', activated: true }))).toHaveBeenCalled();
  await expect(
    enter((await service.challengeFor('u1'))!)
  ).rejects.toBeTruthy();
});
