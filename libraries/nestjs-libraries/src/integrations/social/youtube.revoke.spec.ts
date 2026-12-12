/**
 * The revoke error carries Google's status and error code, never the token:
 * the deletion service treats a 400 `invalid_token` / `invalid_grant` as
 * "already revoked" and retries anything else.
 */
import 'reflect-metadata';
import { YoutubeProvider } from '@gitroom/nestjs-libraries/integrations/social/youtube.provider';

const respond = (status: number, body: unknown) =>
  jest.spyOn(global, 'fetch').mockResolvedValue(
    new Response(typeof body === 'string' ? body : JSON.stringify(body), { status })
  );

describe('YoutubeProvider.revokeToken', () => {
  afterEach(() => jest.restoreAllMocks());

  it('posts the token to Google and resolves on 200', async () => {
    const fetch = respond(200, {});

    await expect(new YoutubeProvider().revokeToken('secret-token')).resolves.toBeUndefined();

    const [url, init] = fetch.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://oauth2.googleapis.com/revoke');
    expect(String(init.body)).toBe('token=secret-token');
  });

  it("exposes Google's error code and status, without the token", async () => {
    respond(400, { error: 'invalid_token', error_description: 'Token expired or revoked: secret-token' });

    const err: any = await new YoutubeProvider().revokeToken('secret-token').catch((e) => e);

    expect(err).toMatchObject({ status: 400, code: 'invalid_token' });
    expect(err.message).not.toContain('secret-token');
  });

  it('leaves the code undefined when the body is not JSON', async () => {
    respond(503, '<html>Service Unavailable</html>');

    const err: any = await new YoutubeProvider().revokeToken('secret-token').catch((e) => e);

    expect(err).toMatchObject({ status: 503, code: undefined });
  });
});
