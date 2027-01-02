import { createHmac, randomBytes, timingSafeEqual } from 'crypto';

const BASE32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const STEP_SECONDS = 30;
const DIGITS = 6;

export const toBase32 = (bytes: Buffer) => {
  const bits = [...bytes].map((b) => b.toString(2).padStart(8, '0')).join('');
  return (bits.match(/.{1,5}/g) || [])
    .map((group) => BASE32[parseInt(group.padEnd(5, '0'), 2)])
    .join('');
};

const fromBase32 = (text: string) => {
  const bits = [...text]
    .map((char) => BASE32.indexOf(char).toString(2).padStart(5, '0'))
    .join('');
  return Buffer.from((bits.match(/.{8}/g) || []).map((b) => parseInt(b, 2)));
};

export const createTotpSecret = () => toBase32(randomBytes(20));

// RFC 6238 with the defaults every authenticator app uses: SHA-1, 30 s, 6 digits.
export const totpCode = (secret: string, step: number) => {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const digest = createHmac('sha1', fromBase32(secret))
    .update(counter)
    .digest();
  const offset = digest[digest.length - 1] & 0xf;
  const number = digest.readUInt32BE(offset) & 0x7fffffff;
  return String(number % 10 ** DIGITS).padStart(DIGITS, '0');
};

// The time step a code belongs to, or null. One step either side is allowed
// for a phone clock that is slightly off.
export const matchTotpStep = (secret: string, code: string, now: Date) => {
  if (!/^\d{6}$/.test(code)) {
    return null;
  }
  const current = Math.floor(now.getTime() / 1000 / STEP_SECONDS);
  const match = [current, current - 1, current + 1].find((step) =>
    timingSafeEqual(Buffer.from(totpCode(secret, step)), Buffer.from(code))
  );
  return match ?? null;
};

export const totpUri = (secret: string, account: string, issuer: string) =>
  `otpauth://totp/${encodeURIComponent(`${issuer}:${account}`)}` +
  `?secret=${secret}&issuer=${encodeURIComponent(issuer)}`;
