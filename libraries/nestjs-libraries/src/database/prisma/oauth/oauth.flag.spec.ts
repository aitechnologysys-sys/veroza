import { OAuthService } from './oauth.service';

describe('OAuthService: third-party tokens follow POSTARYX_ENABLE_OAUTH_APPS', () => {
  const env = { ...process.env };
  const authorization = { organization: { id: 'org-1' }, userId: 'user-1' };
  const repository = {
    findByAccessToken: jest.fn().mockResolvedValue(authorization),
  };
  const service = new OAuthService(repository as any);

  afterEach(() => {
    process.env = { ...env };
    jest.clearAllMocks();
  });

  it('off (unset): a pos_ token is unknown and the database is not asked', async () => {
    delete process.env.POSTARYX_ENABLE_OAUTH_APPS;
    await expect(service.getOrgByOAuthToken('pos_abc')).resolves.toBeNull();
    expect(repository.findByAccessToken).not.toHaveBeenCalled();
  });

  it('off: a self-hosted relay token is unknown too', async () => {
    delete process.env.POSTARYX_ENABLE_OAUTH_APPS;
    process.env.MCP_SELF_HOSTED_RELAY = 'true';
    await expect(service.getSelfHostedByAccessToken('psh_abc')).resolves.toBeNull();
  });

  it('on: the token resolves to its authorization as before', async () => {
    process.env.POSTARYX_ENABLE_OAUTH_APPS = 'true';
    await expect(service.getOrgByOAuthToken('pos_abc')).resolves.toBe(authorization);
    expect(repository.findByAccessToken).toHaveBeenCalledTimes(1);
  });
});
