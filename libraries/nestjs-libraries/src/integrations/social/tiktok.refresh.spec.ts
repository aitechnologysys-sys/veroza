/**
 * TikTok token answers, for both TikTok channel types: the expiry follows
 * expires_in, and a refresh makes no call after the token exchange (from
 * 31 Jan 2027 the exchange invalidates the old refresh token, so a failure
 * afterwards would lose the new one).
 */
import { TiktokProvider } from '@gitroom/nestjs-libraries/integrations/social/tiktok.provider';
import { TiktokBusinessProvider } from '@gitroom/nestjs-libraries/integrations/social/tiktok.business.provider';
import { tiktokTokenExpiry } from '@gitroom/nestjs-libraries/integrations/social/tiktok.token.expiry';
import { BadBody } from '@gitroom/nestjs-libraries/integrations/social.abstract';

const realFetch = global.fetch;
afterEach(() => {
  global.fetch = realFetch;
});

const mockAnswers = (...bodies: unknown[]) => {
  const fn = jest.fn(async () => {
    const body = bodies.shift();
    return {
      ok: true,
      status: 200,
      json: async () => body,
      text: async () => JSON.stringify(body),
    };
  });
  global.fetch = fn as any;
  return fn;
};

const TOKENS = {
  access_token: 'new-access',
  refresh_token: 'new-refresh',
  expires_in: 86400,
  open_id: 'ab-cd',
};
const PROFILE = { display_name: 'Example', username: 'example' };

describe('tiktokTokenExpiry', () => {
  it.each([
    ['24 hours, less an hour', 86400, 82800],
    ['a shorter lifetime, less an hour', 7200, 3600],
    ['never 0 for a very short lifetime', 3600, 1800],
    ['23 hours when TikTok sends nothing', undefined, 82800],
  ])('%s', (_name, expiresIn, expected) => {
    expect(tiktokTokenExpiry(expiresIn)).toBe(expected);
  });
});

describe('TikTok', () => {
  const provider = new TiktokProvider();

  it('returns the rotated refresh token from a single call', async () => {
    const fetch = mockAnswers({ ...TOKENS, expires_in: 7200 });

    await expect(provider.refreshToken('old')).resolves.toMatchObject({
      accessToken: 'new-access',
      refreshToken: 'new-refresh',
      expiresIn: 3600,
      id: 'abcd',
    });
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("surfaces TikTok's reason when the refresh is refused", async () => {
    mockAnswers({
      error: 'invalid_grant',
      error_description: 'Refresh token is invalid or expired.',
    });

    const error = await provider.refreshToken('old').catch((err) => err);

    expect(error).toBeInstanceOf(BadBody);
    expect(error.message).toBe('Refresh token is invalid or expired.');
  });

  it('uses expires_in when a channel is connected', async () => {
    mockAnswers(
      { ...TOKENS, expires_in: 7200, scope: provider.scopes.join(',') },
      { data: { user: { ...PROFILE, open_id: 'ab-cd', avatar_url: '' } } }
    );

    await expect(
      provider.authenticate({ code: 'c', codeVerifier: 'v' })
    ).resolves.toMatchObject({ expiresIn: 3600, name: 'Example' });
  });
});

describe('TikTok Business', () => {
  const provider = new TiktokBusinessProvider();

  it('returns the rotated refresh token from a single call', async () => {
    const fetch = mockAnswers({
      code: 0,
      data: { ...TOKENS, expires_in: 7200 },
    });

    await expect(provider.refreshToken('old')).resolves.toMatchObject({
      accessToken: 'new-access',
      refreshToken: 'new-refresh',
      expiresIn: 3600,
      id: 'ab-cd',
    });
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('uses expires_in when a channel is connected', async () => {
    mockAnswers(
      {
        code: 0,
        data: { ...TOKENS, expires_in: 7200, scope: provider.scopes.join(',') },
      },
      { code: 0, data: PROFILE }
    );

    await expect(
      provider.authenticate({ code: 'c', codeVerifier: 'v' })
    ).resolves.toMatchObject({ expiresIn: 3600, name: 'Example' });
  });
});
