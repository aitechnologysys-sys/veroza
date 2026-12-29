/**
 * The parts of two-step login that only a real Postgres can prove: what
 * happens when two requests arrive at the same moment, and what follows a
 * login that is swapped or deleted.
 * Skipped unless DB_E2E_DATABASE_URL points at a throwaway database.
 */
import { randomUUID } from 'crypto';
import { PrismaClient } from '@prisma/client';
import { TwoStepRepository } from '@gitroom/nestjs-libraries/database/prisma/two-step/two.step.repository';
import { UsersRepository } from '@gitroom/nestjs-libraries/database/prisma/users/users.repository';

const DATABASE_URL = process.env.DB_E2E_DATABASE_URL;
const describeDb = DATABASE_URL ? describe : describe.skip;

describeDb('two-step login (real Postgres)', () => {
  let prisma: PrismaClient;
  let twoSteps: TwoStepRepository;
  let users: UsersRepository;
  const made: string[] = [];

  const makeUser = async (enabled = true) => {
    const id = `e2e-${randomUUID()}`;
    made.push(id);
    await prisma.user.create({
      data: { id, email: `${id}@example.com`, providerName: 'LOCAL', password: id, timezone: 0 },
    });
    await twoSteps.saveUnfinished(id, `secret-${id}`);
    if (enabled) {
      await twoSteps.enable(id, `secret-${id}`, 100, ['a', 'b', 'c']);
    }
    return id;
  };
  const wins = (results: boolean[]) => results.filter(Boolean).length;

  beforeAll(() => {
    prisma = new PrismaClient({ datasources: { db: { url: DATABASE_URL } } });
    const wrap = { model: prisma } as any;
    twoSteps = new TwoStepRepository(wrap);
    users = new UsersRepository(wrap, wrap);
  });

  afterAll(async () => {
    await prisma.userTwoStep.deleteMany({ where: { userId: { in: made } } });
    await prisma.user.deleteMany({ where: { id: { in: made } } });
    await prisma.$disconnect();
  });

  it('starting again replaces an unfinished setup, never one that is on', async () => {
    const id = await makeUser(false);

    await expect(twoSteps.saveUnfinished(id, 'second')).resolves.toBe(true);
    await expect(twoSteps.enable(id, 'first', 1, [])).resolves.toBe(false);
    await expect(twoSteps.enable(id, 'second', 1, ['x'])).resolves.toBe(true);
    await expect(twoSteps.saveUnfinished(id, 'third')).resolves.toBe(false);
    expect((await twoSteps.find(id))!.secret).toBe('second');
  });

  it('allows five tries an hour, also when they come at once', async () => {
    const id = await makeUser();
    const now = new Date('2026-12-29T10:00:00Z');

    const tries = await Promise.all(Array.from({ length: 12 }, () => twoSteps.takeAttempt(id, now)));

    expect(wins(tries)).toBe(5);
    await expect(twoSteps.takeAttempt(id, new Date('2026-12-29T11:00:01Z'))).resolves.toBe(true);
    await twoSteps.resetAttempts(id);
    expect((await twoSteps.find(id))!.attempts).toBe(0);
  });

  it('one code or backup code opens one login, also when sent twice at once', async () => {
    const id = await makeUser();

    expect(wins(await Promise.all([1, 2, 3].map(() => twoSteps.useStep(id, 101))))).toBe(1);
    await expect(twoSteps.useStep(id, 100)).resolves.toBe(false);
    expect(wins(await Promise.all([1, 2, 3].map(() => twoSteps.useBackupCode(id, ['a', 'b', 'c'], 'b'))))).toBe(1);
    expect((await twoSteps.find(id))!.backupCodes).toEqual(['a', 'c']);
  });

  it('new backup codes and turning off touch only that account', async () => {
    const [one, other] = [await makeUser(), await makeUser()];

    await expect(twoSteps.replaceBackupCodes(one, ['n'])).resolves.toBe(true);
    await twoSteps.remove(one);
    await expect(twoSteps.replaceBackupCodes(one, ['n'])).resolves.toBe(false);
    expect(await twoSteps.find(one)).toBeNull();
    expect((await twoSteps.find(other))!.backupCodes).toEqual(['a', 'b', 'c']);
  });

  it('moves with the login when an admin swaps two logins', async () => {
    const withTwoStep = await makeUser();
    const without = await makeUser();
    await twoSteps.remove(without);

    await users.switchUserCredentials(withTwoStep, without);

    expect(await twoSteps.find(withTwoStep)).toBeNull();
    expect(await twoSteps.find(without)).toMatchObject({
      secret: `secret-${withTwoStep}`,
      backupCodes: ['a', 'b', 'c'],
      lastUsedStep: 100,
    });
  });

  it('swaps both when both logins have it', async () => {
    const [one, two] = [await makeUser(), await makeUser()];

    await users.switchUserCredentials(one, two);

    expect((await twoSteps.find(one))!.secret).toBe(`secret-${two}`);
    expect((await twoSteps.find(two))!.secret).toBe(`secret-${one}`);
  });

  it('is erased with the account', async () => {
    const id = await makeUser();
    await users.deleteAccount(id);

    expect(await twoSteps.find(id)).toBeNull();
  });
});
