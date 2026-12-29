import { Injectable } from '@nestjs/common';
import { PrismaRepository } from '@gitroom/nestjs-libraries/database/prisma/prisma.service';

const MAX_ATTEMPTS = 5;
const ATTEMPTS_WINDOW_MS = 60 * 60 * 1000;

// Every write that uses something up (a try, a code, a backup code) is one
// conditional update, so of two requests at the same moment only one wins.
@Injectable()
export class TwoStepRepository {
  constructor(private _twoStep: PrismaRepository<'userTwoStep'>) {}

  find(userId: string) {
    return this._twoStep.model.userTwoStep.findUnique({ where: { userId } });
  }

  // Starting again replaces an unfinished setup, never one that is on, and
  // keeps the count of tries.
  async saveUnfinished(userId: string, secret: string) {
    await this._twoStep.model.userTwoStep.createMany({
      data: [{ userId, secret }],
      skipDuplicates: true,
    });
    return this.changed({ userId, enabledAt: null }, { secret });
  }

  enable(
    userId: string,
    secret: string,
    lastUsedStep: number,
    backupCodes: string[]
  ) {
    return this.changed(
      { userId, secret, enabledAt: null },
      { enabledAt: new Date(), lastUsedStep, backupCodes, attempts: 0 }
    );
  }

  async takeAttempt(userId: string, now = new Date()) {
    const windowStart = new Date(now.getTime() - ATTEMPTS_WINDOW_MS);
    return (
      (await this.changed(
        {
          userId,
          OR: [{ attemptsSince: null }, { attemptsSince: { lt: windowStart } }],
        },
        { attempts: 1, attemptsSince: now }
      )) ||
      this.changed(
        { userId, attempts: { lt: MAX_ATTEMPTS } },
        { attempts: { increment: 1 } }
      )
    );
  }

  resetAttempts(userId: string) {
    return this.changed({ userId }, { attempts: 0 });
  }

  useStep(userId: string, step: number) {
    return this.changed(
      {
        userId,
        enabledAt: { not: null },
        OR: [{ lastUsedStep: null }, { lastUsedStep: { lt: step } }],
      },
      { lastUsedStep: step, attempts: 0 }
    );
  }

  useBackupCode(userId: string, backupCodes: string[], used: string) {
    return this.changed(
      {
        userId,
        enabledAt: { not: null },
        backupCodes: { equals: backupCodes },
      },
      { backupCodes: backupCodes.filter((code) => code !== used), attempts: 0 }
    );
  }

  replaceBackupCodes(userId: string, backupCodes: string[]) {
    return this.changed(
      { userId, enabledAt: { not: null } },
      { backupCodes }
    );
  }

  remove(userId: string) {
    return this._twoStep.model.userTwoStep.deleteMany({ where: { userId } });
  }

  private async changed(
    where: NonNullable<
      Parameters<PrismaRepository<'userTwoStep'>['model']['userTwoStep']['updateMany']>[0]
    >['where'],
    data: Parameters<
      PrismaRepository<'userTwoStep'>['model']['userTwoStep']['updateMany']
    >[0]['data']
  ) {
    const { count } = await this._twoStep.model.userTwoStep.updateMany({
      where,
      data,
    });
    return count > 0;
  }
}
