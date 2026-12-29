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
  return { service, controller: new TwoStepController(service as any) };
};

const actions = (c: TwoStepController, req: any) => [
  () => c.start(user, req, { password: 'p' }),
  () => c.enable(user, req, { code: '1' }),
  () => c.renewBackupCodes(user, req, { proof: 'x' }),
  () => c.disable(user, req, { proof: 'y' }),
];

it('passes each action on for the signed-in user', async () => {
  const { service, controller } = build();
  const results = await Promise.all(actions(controller, request()).map((run) => run()));

  expect(await controller.status(user)).toEqual({ enabled: true, backupCodesLeft: 4 });
  expect(results).toEqual([{ secret: 's', qr: 'q' }, { backupCodes: ['a'] }, { backupCodes: ['b'] }, { enabled: false }]);
  expect(service.start).toHaveBeenCalledWith('u1', 'p');
  expect(service.enable).toHaveBeenCalledWith('u1', '1');
  expect(service.renewBackupCodes).toHaveBeenCalledWith('u1', 'x');
  expect(service.disable).toHaveBeenCalledWith('u1', 'y');
});

it.each([
  ['cookie', { cookies: { impersonate: 'x' } }],
  ['header', { headers: { impersonate: 'x' } }],
])('an admin viewing as a customer can change nothing (%s)', async (_name, extra) => {
  const { service, controller } = build();
  for (const run of actions(controller, request(extra))) {
    await expect(run()).rejects.toMatchObject({ status: 400 });
  }

  expect(service.start).not.toHaveBeenCalled();
  expect(service.enable).not.toHaveBeenCalled();
  expect(service.renewBackupCodes).not.toHaveBeenCalled();
  expect(service.disable).not.toHaveBeenCalled();
});

it('answers a known problem with its name, and hides nothing else', async () => {
  const { service, controller } = build();
  service.enable.mockRejectedValueOnce(new TwoStepError('two_step_too_many'));
  await expect(controller.enable(user, request(), { code: '1' })).rejects.toMatchObject({
    status: 400,
    message: 'two_step_too_many',
  });

  service.enable.mockRejectedValueOnce(new Error('database down'));
  await expect(controller.enable(user, request(), { code: '1' })).rejects.toThrow('database down');
});
