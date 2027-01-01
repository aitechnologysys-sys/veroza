import { hashSync } from 'bcrypt';
import { AuthService } from '@gitroom/helpers/auth/auth.service';
import { totpCode } from '@gitroom/helpers/auth/totp';
import { TwoStepService } from '@gitroom/nestjs-libraries/database/prisma/two-step/two.step.service';

const NOW = new Date('2026-12-29T10:00:00Z');
const STEP = Math.floor(NOW.getTime() / 30000);
const PASSWORD = 'correct horse';
const saved = process.env.JWT_SECRET;

// The rules of the repository in memory; two.step.repository.e2e.spec.ts
// checks the real one.
const build = (user: any = {}) => {
  let row: any = null;
  const account = {
    id: 'u1',
    email: 'dana@studio.com',
    providerName: 'LOCAL',
    password: hashSync(PASSWORD, 4),
    ...user,
  };
  const repository = {
    find: async () => (row ? { ...row } : null),
    saveUnfinished: async (userId: string, secret: string) => {
      if (row?.enabledAt) return false;
      row = { attempts: 0, backupCodes: [], ...row, userId, secret };
      return true;
    },
    enable: async (_u: string, _s: string, step: number, codes: string[]) => {
      if (row.enabledAt) return false;
      row = { ...row, enabledAt: NOW, lastUsedStep: step, backupCodes: codes, attempts: 0 };
      return true;
    },
    takeAttempt: async () => row.attempts++ < 5,
    useStep: async (_u: string, step: number) => {
      if (step <= row.lastUsedStep) return false;
      row.lastUsedStep = step;
      row.attempts = 0;
      return true;
    },
    useBackupCode: async (_u: string, codes: string[], used: string) => {
      row.backupCodes = codes.filter((code) => code !== used);
      row.attempts = 0;
      return true;
    },
    replaceBackupCodes: async (_u: string, codes: string[]) => {
      row.backupCodes = codes;
      return true;
    },
    remove: async () => (row = null),
  };
  const service = new TwoStepService(
    repository as any,
    { getUserById: async () => account } as any
  );
  return { service, repository, row: () => row };
};

const turnedOn = async () => {
  const built = build();
  const { secret } = await built.service.start('u1', PASSWORD);
  const { backupCodes } = await built.service.enable('u1', totpCode(secret, STEP - 1));
  return { ...built, secret, backupCodes };
};

beforeEach(() => {
  process.env.JWT_SECRET = 'test-secret';
  // only the clock: drawing the QR code needs real timers
  jest
    .useFakeTimers({ doNotFake: ['nextTick', 'setImmediate', 'setTimeout'] })
    .setSystemTime(NOW);
});
afterEach(() => jest.useRealTimers());
afterAll(() => {
  process.env.JWT_SECRET = saved;
});

describe('turning on', () => {
  it('needs the password first', async () => {
    const { service, row } = build();

    await expect(service.start('u1', 'wrong')).rejects.toThrow('two_step_wrong_password');
    expect(row()).toBeNull();
  });

  it('is only for accounts with an email and password', async () => {
    await expect(build({ providerName: 'GOOGLE' }).service.start('u1', PASSWORD)).rejects.toThrow('two_step_failed');
  });

  it('is on only after a right code, and stores nothing readable', async () => {
    const { service, row } = build();
    const { secret, qr } = await service.start('u1', PASSWORD);

    expect(qr).toMatch(/^data:image\/png;base64,/);
    expect(await service.status('u1')).toEqual({ enabled: false, backupCodesLeft: 0 });
    expect(await service.challengeFor('u1')).toBeNull();
    await expect(service.enable('u1', '000000')).rejects.toThrow('two_step_wrong_code');

    const code = totpCode(secret, STEP);
    const { backupCodes } = await service.enable('u1', `${code.slice(0, 3)} ${code.slice(3)}`);

    expect(await service.status('u1')).toEqual({ enabled: true, backupCodesLeft: 10 });
    expect(new Set(backupCodes).size).toBe(10);
    expect(backupCodes[0]).toMatch(/^[A-Z2-7]{4}-[A-Z2-7]{4}-[A-Z2-7]{4}$/);
    expect(JSON.stringify(row())).not.toContain(secret);
    expect(JSON.stringify(row())).not.toContain(backupCodes[0].replace(/-/g, ''));
  });

  it('cannot start or finish again while it is on', async () => {
    const { service, secret } = await turnedOn();

    await expect(service.start('u1', PASSWORD)).rejects.toThrow('two_step_failed');
    await expect(service.enable('u1', totpCode(secret, STEP))).rejects.toThrow('two_step_failed');
  });

  it('of two requests at once only one shows backup codes', async () => {
    const { service, repository } = build();
    const { secret } = await service.start('u1', PASSWORD);
    repository.enable = async () => false;

    await expect(service.enable('u1', totpCode(secret, STEP))).rejects.toThrow('two_step_failed');
  });
});

describe('codes at login', () => {
  it('takes a code from the app once', async () => {
    const { service, secret } = await turnedOn();
    const code = totpCode(secret, STEP);

    await expect(service.checkCode('u1', code)).resolves.toBeUndefined();
    await expect(service.checkCode('u1', code)).rejects.toThrow('two_step_wrong_code');
  });

  it('takes a backup code once, however it is typed', async () => {
    const { service, backupCodes } = await turnedOn();

    await service.checkCode('u1', backupCodes[3].toLowerCase().replace(/-/g, ' '));
    expect((await service.status('u1')).backupCodesLeft).toBe(9);
    await expect(service.checkCode('u1', backupCodes[3])).rejects.toThrow('two_step_wrong_code');
  });

  it('stops after five wrong codes, even for the right one', async () => {
    const { service, secret } = await turnedOn();
    for (let i = 0; i < 5; i++) {
      await expect(service.checkCode('u1', '000000')).rejects.toThrow('two_step_wrong_code');
    }

    await expect(service.checkCode('u1', totpCode(secret, STEP))).rejects.toThrow('two_step_too_many');
  });

  it('still takes backup codes after JWT_SECRET changed', async () => {
    const { service, secret, backupCodes } = await turnedOn();
    process.env.JWT_SECRET = 'another-secret';

    await expect(service.checkCode('u1', totpCode(secret, STEP))).rejects.toThrow('two_step_wrong_code');
    await expect(service.checkCode('u1', backupCodes[0])).resolves.toBeUndefined();
  });

  it('asks to sign in again when it was turned off meanwhile', async () => {
    await expect(build().service.checkCode('u1', '000000')).rejects.toThrow('two_step_expired');
  });
});

describe('the challenge between password and code', () => {
  it('names the account for five minutes', async () => {
    const { service } = await turnedOn();
    const challenge = (await service.challengeFor('u1'))!;

    expect(service.readChallenge(challenge)).toBe('u1');
    jest.setSystemTime(NOW.getTime() + 5 * 60 * 1000);
    expect(service.readChallenge(challenge)).toBeNull();
  });

  it('is not a login, and other signed links are not a challenge', async () => {
    const { service } = await turnedOn();
    const payload = AuthService.verifyJWT((await service.challengeFor('u1'))!) as any;

    // no id: refused by the login check. expires: refused by enterprise links.
    expect(payload).not.toHaveProperty('id');
    expect(payload).toHaveProperty('expires');
    expect(service.readChallenge(AuthService.signJWT({ id: 'u1', twoStepUserId: 'u1', expires: '2027-01-01' }))).toBeNull();
    expect(service.readChallenge('nonsense')).toBeNull();
  });
});

describe('turning off and new backup codes', () => {
  const actions = [
    ['turning off', 'disable'],
    ['new backup codes', 'renewBackupCodes'],
  ] as const;

  it.each(actions)('%s: the password is not enough, and nothing changes', async (_name, action) => {
    const { service, secret, row } = await turnedOn();
    const before = { ...row() };

    await expect(service[action]('u1', PASSWORD)).rejects.toThrow('two_step_wrong_code');
    expect(row()).toEqual({ ...before, attempts: 1 });
    await expect(service.checkCode('u1', totpCode(secret, STEP))).resolves.toBeUndefined();
  });

  it.each(actions)('%s: the password uses up the same five tries', async (_name, action) => {
    const { service, secret } = await turnedOn();
    for (let i = 0; i < 5; i++) {
      await expect(service[action]('u1', PASSWORD)).rejects.toThrow('two_step_wrong_code');
    }

    await expect(service[action]('u1', totpCode(secret, STEP))).rejects.toThrow('two_step_too_many');
  });

  it.each(actions)('%s: a code from the app works, unless it was used already', async (_name, action) => {
    const { service, secret } = await turnedOn();
    const used = totpCode(secret, STEP);
    await service.checkCode('u1', used);

    await expect(service[action]('u1', used)).rejects.toThrow('two_step_wrong_code');
    await service[action]('u1', totpCode(secret, STEP + 1));
  });

  it.each(actions)('%s: a backup code works, unless it was used already', async (_name, action) => {
    const { service, backupCodes } = await turnedOn();
    await service.checkCode('u1', backupCodes[0]);

    await expect(service[action]('u1', backupCodes[0])).rejects.toThrow('two_step_wrong_code');
    await service[action]('u1', backupCodes[1]);
  });

  it('is off afterwards', async () => {
    const { service, secret } = await turnedOn();
    await service.disable('u1', totpCode(secret, STEP));

    expect((await service.status('u1')).enabled).toBe(false);
  });

  it('new backup codes replace the old ones', async () => {
    const { service, secret, backupCodes } = await turnedOn();
    const renewed = await service.renewBackupCodes('u1', totpCode(secret, STEP));

    expect(renewed.backupCodes).toHaveLength(10);
    await expect(service.checkCode('u1', backupCodes[0])).rejects.toThrow('two_step_wrong_code');
    await expect(service.checkCode('u1', renewed.backupCodes[0])).resolves.toBeUndefined();
  });

  it('gives no new codes when it was turned off meanwhile', async () => {
    const { service, repository, secret } = await turnedOn();
    repository.replaceBackupCodes = async () => false;

    await expect(service.renewBackupCodes('u1', totpCode(secret, STEP))).rejects.toThrow('two_step_failed');
  });
});
