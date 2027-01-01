import { Response } from 'express';
import { User } from '@prisma/client';
import dayjs from 'dayjs';
import { AuthService } from '@gitroom/helpers/auth/auth.service';
import { getCookieUrlFromDomain } from '@gitroom/helpers/subdomain/subdomain.management';

// Every token says what it is for, so the link in an email never works as a login.
type Purpose = 'login' | 'activate' | 'reset';

export const LOGIN_DAYS = 30;
const DAY_IN_SECONDS = 24 * 60 * 60;

// Logins and links from before this file have no purpose and no end. They
// stop working on this date. Before a deploy it must be at least LOGIN_DAYS
// away, or people who were away are signed out. After it, remove the "old" parts.
export const OLD_LOGINS_END = new Date('2027-03-01T00:00:00Z');

const now = () => Math.floor(Date.now() / 1000);

const verified = (token: string): any => {
  try {
    return AuthService.verifyJWT(token);
  } catch {
    return null;
  }
};

const read = (token: string, purpose: Purpose) => {
  const payload = verified(token);
  const isOld = !payload?.purpose && Date.now() < OLD_LOGINS_END.getTime();

  return typeof payload?.id === 'string' &&
    (isOld || payload.purpose === purpose)
    ? { ...payload, isOld }
    : null;
};

// `keptAt` is for the one browser that stays signed in when all logins of a user
// end: the exact sessionsValidAfter of that moment. See hasEnded.
export const createLogin = (user: Pick<User, 'id'>, keptAt?: Date) =>
  AuthService.signJWT({
    id: user.id,
    purpose: 'login',
    ...(keptAt ? { keptAt: keptAt.getTime() } : {}),
    exp: now() + LOGIN_DAYS * DAY_IN_SECONDS,
  });

export const readLogin = (token: string) => {
  const payload = read(token, 'login');
  // an old login is the whole user, always an activated one
  if (!payload || (payload.isOld && payload.activated !== true)) {
    return null;
  }

  return {
    id: payload.id as string,
    iat: payload.iat as number,
    keptAt: payload.keptAt as number | undefined,
    renew: payload.isOld || now() - payload.iat > DAY_IN_SECONDS,
  };
};

// Ending all logins also refuses the ones made in the same second. The kept one
// is let through only until logins are ended again, even within that second.
export const hasEnded = (
  login: { iat: number; keptAt?: number },
  sessionsValidAfter?: Date | null
) =>
  AuthService.issuedBefore(login, sessionsValidAfter) &&
  login.keptAt !== sessionsValidAfter.getTime();

export const createActivation = (user: Pick<User, 'id' | 'email'>) =>
  AuthService.signJWT({ id: user.id, email: user.email, purpose: 'activate' });

export const readActivation = (token: string) => {
  const payload = read(token, 'activate');
  if (!payload || (payload.isOld && payload.activated !== false)) {
    return null;
  }

  return { id: payload.id as string, email: payload.email as string };
};

export const createReset = (user: Pick<User, 'id'>) =>
  AuthService.signJWT({
    id: user.id,
    purpose: 'reset',
    expires: dayjs().add(20, 'minutes').format('YYYY-MM-DD HH:mm:ss'),
  });

export const readReset = (token: string) => {
  const payload = read(token, 'reset');
  if (!payload?.expires || dayjs(payload.expires).isBefore(dayjs())) {
    return null;
  }

  return { id: payload.id as string, iat: payload.iat as number };
};

export const setLogin = (response: Response, login: string) => {
  response.cookie('auth', login, {
    domain: getCookieUrlFromDomain(process.env.FRONTEND_URL!),
    ...(!process.env.NOT_SECURED
      ? {
          secure: true,
          httpOnly: true,
          sameSite: 'none',
        }
      : {}),
    expires: new Date(Date.now() + LOGIN_DAYS * DAY_IN_SECONDS * 1000),
  });

  if (process.env.NOT_SECURED) {
    response.header('auth', login);
  }
};
