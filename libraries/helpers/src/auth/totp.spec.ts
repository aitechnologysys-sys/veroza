import {
  createTotpSecret,
  matchTotpStep,
  toBase32,
  totpCode,
  totpUri,
} from '@gitroom/helpers/auth/totp';

// RFC 6238 appendix B, SHA-1. The RFC prints 8 digits; ours are the last 6.
const RFC_SECRET = toBase32(Buffer.from('12345678901234567890'));

describe('authenticator codes', () => {
  it('encodes the RFC secret the way apps expect it', () => {
    expect(RFC_SECRET).toBe('GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ');
  });

  it.each([
    [59, '94287082'],
    [1111111109, '07081804'],
    [1111111111, '14050471'],
    [1234567890, '89005924'],
    [2000000000, '69279037'],
    [20000000000, '65353130'],
  ])('matches the RFC code at %d seconds', (seconds, rfcCode) => {
    expect(totpCode(RFC_SECRET, Math.floor(seconds / 30))).toBe(
      rfcCode.slice(-6)
    );
  });

  it('accepts the code before and after, and nothing further away', () => {
    const now = new Date(1111111111 * 1000);
    const step = Math.floor(1111111111 / 30);

    for (const near of [step - 1, step, step + 1]) {
      expect(matchTotpStep(RFC_SECRET, totpCode(RFC_SECRET, near), now)).toBe(
        near
      );
    }
    for (const far of [step - 2, step + 2]) {
      expect(
        matchTotpStep(RFC_SECRET, totpCode(RFC_SECRET, far), now)
      ).toBeNull();
    }
  });

  it.each(['', '12345', '1234567', 'abcdef', '12 456'])(
    'refuses %p',
    (code) => {
      expect(matchTotpStep(RFC_SECRET, code, new Date())).toBeNull();
    }
  );

  it('makes a new 160-bit secret each time', () => {
    const secret = createTotpSecret();
    expect(secret).toMatch(/^[A-Z2-7]{32}$/);
    expect(createTotpSecret()).not.toBe(secret);
  });

  it('builds the link in the QR code', () => {
    expect(totpUri('ABC', 'dana+1@studio.com', 'Postaryx')).toBe(
      'otpauth://totp/Postaryx%3Adana%2B1%40studio.com?secret=ABC&issuer=Postaryx'
    );
  });
});
