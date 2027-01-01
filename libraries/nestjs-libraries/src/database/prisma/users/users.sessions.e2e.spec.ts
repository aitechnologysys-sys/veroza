// Real Postgres: skipped unless DB_E2E_DATABASE_URL points at a throwaway database with the schema pushed.
import { PrismaClient } from '@prisma/client';
import { UsersRepository } from '@gitroom/nestjs-libraries/database/prisma/users/users.repository';
import { AuthMiddleware } from '@gitroom/backend/services/auth/auth.middleware';
import { createLogin } from '@gitroom/backend/services/auth/session.token';

const url = process.env.DB_E2E_DATABASE_URL;

(url ? describe : describe.skip)('ending logins (Postgres)', () => {
  const prisma = new PrismaClient({ datasources: { db: { url: url || 'postgresql://unused' } } });
  const repository = new UsersRepository({ model: prisma } as any, { model: prisma } as any);
  const middleware = new AuthMiddleware(
    { getOrgsByUserId: async () => [{ id: 'o1', apiKey: 'key', users: [{ disabled: false }] }] } as any,
    repository as any
  );
  const emails = ['dana@e2e.example.com', 'maya@e2e.example.com'];
  const make = () =>
    Promise.all(
      emails.map((email) =>
        prisma.user.create({ data: { email, providerName: 'LOCAL', password: 'x', timezone: 0 } })
      )
    );
  const works = async (auth: string) => {
    const next = jest.fn();
    const req = { method: 'GET', headers: {}, cookies: { auth } } as any;
    await middleware.use(req, { cookie: jest.fn(), header: jest.fn() } as any, next).catch(() => undefined);
    return next.mock.calls.length === 1;
  };

  beforeAll(() => {
    process.env.JWT_SECRET = 'test-secret';
    process.env.FRONTEND_URL = 'https://app.example.com';
  });
  afterEach(() => prisma.user.deleteMany({ where: { email: { in: emails } } }));
  afterAll(() => prisma.$disconnect());

  it.each([
    ['sign out everywhere', (id: string) => repository.endAllSessions(id)],
    ['a password reset', (id: string) => repository.updatePassword(id, 'new')],
  ])('%s ends every login of that user only', async (_name, end) => {
    const [dana, maya] = await make();
    const [phone, laptop, other] = [createLogin(dana), createLogin(dana), createLogin(maya)];
    expect([await works(phone), await works(laptop), await works(other)]).toEqual([true, true, true]);
    await end(dana.id);

    expect([await works(phone), await works(laptop), await works(other)]).toEqual([false, false, true]);
  });

  it('stays with the account when two accounts swap how they sign in', async () => {
    const [dana, maya] = await make();
    await repository.endAllSessions(dana.id);
    await repository.switchUserCredentials(dana.id, maya.id);

    expect(await works(createLogin(dana))).toBe(false);
    expect(await works(createLogin(maya))).toBe(true);
  });
});
