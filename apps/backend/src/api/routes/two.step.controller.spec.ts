import { TwoStepController } from '@gitroom/backend/api/routes/two.step.controller';
import { TwoStepError } from '@gitroom/nestjs-libraries/database/prisma/two-step/two.step.service';

const user = { id: 'u1' } as any;
const request = (extra: any = {}) => ({ cookies: {}, headers: {}, ...extra }) as any;

const build = () => {
  const service = {
    status: jest.fn(async () => ({ enabled: true, backupCodesLeft: 4 })),
    start: jest.fn(async () => ({ secret: 's', qr: 'q' })),
    enable: jest.fn(async () => ({ backupCodes: ['a'] })),
    renewBackupCodes: jest.fn(async () => ({ backupCodes: ['b'] })),
    disable: jest.fn(async () => undefined),
  };
  const users = { endAllSessions: jest.fn(async () => ({ sessionsValidAfter: new Date() })) };
  return { service, users, controller: new TwoStepController(service as any, users as any) };
};

const response = { cookie: jest.fn(), header: jest.fn() } as any;

beforeAll(() => {
  process.env.JWT_SECRET = 'test-secret';
  process.env.FRONTEND_URL = 'https://app.example.com';
});

const actions = (c: TwoStepController, req: any) => [
  () => c.start(user, req, { password: 'p' }),
  () => c.enable(user, req, { code: '1' }, response),
  () => c.renewBackupCodes(user, req, { code: 'x' }),
  () => c.disable(user, req, { code: 'y' }),
];

it('passes each action on for the signed-in user', async () => {
  const { service, controller } = build();
  const results = await Promise.all(actions(controller, request()).map((run) => run()));

  expect(await controller.status(user)).toEqual({ enabled: true, backupCodesLeft: 4 });
  expect(results).toEqual([{ secret: 's', qr: 'q' }, { backupCodes: ['a'], othersSignedOut: true }, { backupCodes: ['b'] }, { enabled: false }]);
  expect(service.start).toHaveBeenCalledWith('u1', 'p');
  expect(service.enable).toHaveBeenCalledWith('u1', '1');
  expect(service.renewBackupCodes).toHaveBeenCalledWith('u1', 'x');
  expect(service.disable).toHaveBeenCalledWith('u1', 'y');
});

it.each([
  ['cookie', { cookies: { impersonate: 'x' } }],
  ['header', { headers: { impersonate: 'x' } }],
])('an admin viewing as a customer can change nothing (%s)', async (_name, extra) => {
  const { service, users, controller } = build();
  for (const run of actions(controller, request(extra))) {
    await expect(run()).rejects.toMatchObject({ status: 400 });
  }

  expect(service.start).not.toHaveBeenCalled();
  expect(service.enable).not.toHaveBeenCalled();
  expect(service.renewBackupCodes).not.toHaveBeenCalled();
  expect(service.disable).not.toHaveBeenCalled();
  expect(users.endAllSessions).not.toHaveBeenCalled();
});

it('answers a known problem with its name, and hides nothing else', async () => {
  const { service, controller } = build();
  service.enable.mockRejectedValueOnce(new TwoStepError('two_step_too_many'));
  await expect(controller.enable(user, request(), { code: '1' }, response)).rejects.toMatchObject({
    status: 400,
    message: 'two_step_too_many',
  });

  service.enable.mockRejectedValueOnce(new Error('database down'));
  await expect(controller.enable(user, request(), { code: '1' }, response)).rejects.toThrow('database down');
});
