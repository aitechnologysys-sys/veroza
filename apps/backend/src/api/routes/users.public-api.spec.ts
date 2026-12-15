import 'reflect-metadata';
import { NotFoundException } from '@nestjs/common';
import { GUARDS_METADATA } from '@nestjs/common/constants';
// Pulled in through the controller's imports; its jsdom ships ESM Jest can't load.
jest.mock('isomorphic-dompurify', () => ({
  __esModule: true,
  default: { sanitize: (html: string) => html, addHook: () => undefined },
}));
import { UsersController } from '@gitroom/backend/api/routes/users.controller';

const self = (role: string) => {
  const controller = new UsersController(
    { getSubscriptionByOrganizationId: jest.fn() } as any,
    {} as any,
    {} as any,
    {} as any,
    {} as any,
    {} as any
  );
  return controller.getSelf(
    { id: 'u1' } as any,
    { id: 'org1', apiKey: 'key_123', users: [{ role }] } as any,
    { cookies: {}, headers: {} } as any
  );
};

describe('API key while the public API is off', () => {
  const saved = process.env.PUBLIC_API_ENABLED;
  afterEach(() => {
    if (saved === undefined) delete process.env.PUBLIC_API_ENABLED;
    else process.env.PUBLIC_API_ENABLED = saved;
  });

  it('API key hidden while the public API is off', async () => {
    delete process.env.PUBLIC_API_ENABLED;

    expect((await self('ADMIN')).publicApi).toBe('');
    expect((await self('SUPERADMIN')).publicApi).toBe('');
  });

  it('admins see the API key while the public API is on, members never do', async () => {
    process.env.PUBLIC_API_ENABLED = 'true';

    expect((await self('ADMIN')).publicApi).toBe('key_123');
    expect((await self('SUPERADMIN')).publicApi).toBe('key_123');
    expect((await self('USER')).publicApi).toBe('');
  });

  it('rotating the key answers 404 while the public API is off', () => {
    const [Guard] = Reflect.getMetadata(GUARDS_METADATA, UsersController.prototype.rotateApiKey);
    const guard = new Guard();

    delete process.env.PUBLIC_API_ENABLED;
    expect(() => guard.canActivate()).toThrow(NotFoundException);
    process.env.PUBLIC_API_ENABLED = 'true';
    expect(guard.canActivate()).toBe(true);
  });
});
