import { Injectable } from '@nestjs/common';
import { createHash, randomBytes } from 'crypto';
import { Provider, UserTwoStep } from '@prisma/client';
import { toDataURL } from 'qrcode';
import { AuthService } from '@gitroom/helpers/auth/auth.service';
import {
  createTotpSecret,
  matchTotpStep,
  toBase32,
  totpUri,
} from '@gitroom/helpers/auth/totp';
import { TwoStepRepository } from '@gitroom/nestjs-libraries/database/prisma/two-step/two.step.repository';
import { UsersService } from '@gitroom/nestjs-libraries/database/prisma/users/users.service';

const CHALLENGE_PURPOSE = 'two-step';
const CHALLENGE_MS = 5 * 60 * 1000;
const BACKUP_CODES = 10;

// The browser translates these.
export type TwoStepProblem =
  | 'two_step_wrong_code'
  | 'two_step_wrong_password'
  | 'two_step_wrong_proof'
  | 'two_step_too_many'
  | 'two_step_expired'
  | 'two_step_failed';

export class TwoStepError extends Error {
  constructor(public problem: TwoStepProblem) {
    super(problem);
  }
}

// 60 random bits each, so a plain hash is enough and nothing depends on a key.
const newBackupCodes = () =>
  Array.from({ length: BACKUP_CODES }, () =>
    toBase32(randomBytes(8)).slice(0, 12)
  );
const hashCode = (code: string) =>
  createHash('sha256').update(code).digest('hex');
const forReading = (code: string) => code.match(/.{4}/g)!.join('-');

@Injectable()
export class TwoStepService {
  constructor(
    private _twoStepRepository: TwoStepRepository,
    private _usersService: UsersService
  ) {}

  async status(userId: string) {
    const row = await this._twoStepRepository.find(userId);
    return {
      enabled: !!row?.enabledAt,
      backupCodesLeft: row?.enabledAt ? row.backupCodes.length : 0,
    };
  }

  // The password is asked first, so a borrowed open browser can't lock the
  // owner out of the account.
  async start(userId: string, password: string) {
    const user = await this._usersService.getUserById(userId);
    if (!user || user.providerName !== Provider.LOCAL) {
      throw new TwoStepError('two_step_failed');
    }
    if (!this.isPassword(password, user.password)) {
      throw new TwoStepError('two_step_wrong_password');
    }

    const secret = createTotpSecret();
    const saved = await this._twoStepRepository.saveUnfinished(
      userId,
      AuthService.fixedEncryption(secret)
    );
    if (!saved) {
      throw new TwoStepError('two_step_failed');
    }

    return {
      secret,
      qr: await toDataURL(totpUri(secret, user.email, 'Postaryx'), {
        width: 220,
        margin: 2,
      }),
    };
  }

  async enable(userId: string, code: string) {
    const row = await this._twoStepRepository.find(userId);
    if (!row || row.enabledAt) {
      throw new TwoStepError('two_step_failed');
    }
    await this.takeAttempt(userId);

    const step = this.matchStep(row, code.replace(/\s/g, ''));
    if (step === null) {
      throw new TwoStepError('two_step_wrong_code');
    }

    const codes = newBackupCodes();
    if (
      !(await this._twoStepRepository.enable(
        userId,
        row.secret,
        step,
        codes.map(hashCode)
      ))
    ) {
      throw new TwoStepError('two_step_failed');
    }
    return { backupCodes: codes.map(forReading) };
  }

  async renewBackupCodes(userId: string, proof: string) {
    await this.checkProof(userId, proof);
    const codes = newBackupCodes();
    if (
      !(await this._twoStepRepository.replaceBackupCodes(
        userId,
        codes.map(hashCode)
      ))
    ) {
      throw new TwoStepError('two_step_failed');
    }
    return { backupCodes: codes.map(forReading) };
  }

  async disable(userId: string, proof: string) {
    await this.checkProof(userId, proof);
    await this._twoStepRepository.remove(userId);
  }

  // What a right password gets instead of a login. It has no `id`, so it is
  // never a login, and `expires` makes the other signed links refuse it too.
  async challengeFor(userId: string) {
    const { enabled } = await this.status(userId);
    return enabled
      ? AuthService.signJWT({
          purpose: CHALLENGE_PURPOSE,
          twoStepUserId: userId,
          expires: new Date(Date.now() + CHALLENGE_MS).toISOString(),
        })
      : null;
  }

  readChallenge(challenge: string): string | null {
    try {
      const { purpose, twoStepUserId, expires } = AuthService.verifyJWT(
        challenge
      ) as any;
      return purpose === CHALLENGE_PURPOSE &&
        typeof twoStepUserId === 'string' &&
        new Date(expires) > new Date()
        ? twoStepUserId
        : null;
    } catch {
      return null;
    }
  }

  async checkCode(userId: string, code: string) {
    const row = await this.enabledRow(userId);
    await this.takeAttempt(userId);
    if (!(await this.useCode(row, code))) {
      throw new TwoStepError('two_step_wrong_code');
    }
  }

  private async checkProof(userId: string, proof: string) {
    const row = await this.enabledRow(userId);
    await this.takeAttempt(userId);
    const user = await this._usersService.getUserById(userId);

    if (this.isPassword(proof, user?.password)) {
      await this._twoStepRepository.resetAttempts(userId);
      return;
    }
    if (!(await this.useCode(row, proof))) {
      throw new TwoStepError('two_step_wrong_proof');
    }
  }

  private async enabledRow(userId: string) {
    const row = await this._twoStepRepository.find(userId);
    if (!row?.enabledAt) {
      throw new TwoStepError('two_step_expired');
    }
    return row;
  }

  private async takeAttempt(userId: string) {
    if (!(await this._twoStepRepository.takeAttempt(userId))) {
      throw new TwoStepError('two_step_too_many');
    }
  }

  private isPassword(password: string, hash?: string | null) {
    return !!hash && AuthService.comparePassword(password, hash);
  }

  private async useCode(row: UserTwoStep, typed: string) {
    const code = typed.replace(/[\s-]/g, '').toUpperCase();
    const step = this.matchStep(row, code);
    if (step !== null) {
      return this._twoStepRepository.useStep(row.userId, step);
    }

    const hashed = hashCode(code);
    return (
      row.backupCodes.includes(hashed) &&
      this._twoStepRepository.useBackupCode(row.userId, row.backupCodes, hashed)
    );
  }

  private matchStep(row: UserTwoStep, code: string) {
    try {
      return matchTotpStep(
        AuthService.fixedDecryption(row.secret),
        code,
        new Date()
      );
    } catch {
      // the secret can't be read after JWT_SECRET changed; backup codes still work
      return null;
    }
  }
}
