import { hubspotInstallUrl } from '@gitroom/nestjs-libraries/database/prisma/oauth/oauth.service';

const VARS = ['PUBLIC_API_ENABLED', 'HUBSPOT_APP_CLIENT_ID', 'HUBSPOT_APP_CLIENT_SECRET'];

describe('HubSpot connector card', () => {
  const saved = Object.fromEntries(VARS.map((name) => [name, process.env[name]]));
  beforeEach(() => {
    process.env.HUBSPOT_APP_CLIENT_ID = 'client';
    process.env.HUBSPOT_APP_CLIENT_SECRET = 'secret';
  });
  afterAll(() => {
    for (const name of VARS) {
      if (saved[name] === undefined) delete process.env[name];
      else process.env[name] = saved[name];
    }
  });

  it('HubSpot connector hidden while the public API is off', () => {
    delete process.env.PUBLIC_API_ENABLED;
    expect(hubspotInstallUrl()).toBeUndefined();
  });

  it('HubSpot install link is offered while the public API is on and the app is configured', () => {
    process.env.PUBLIC_API_ENABLED = 'true';
    expect(hubspotInstallUrl()).toMatch(/^https:\/\/app\.hubspot\.com\/oauth\/authorize\?client_id=client&/);
  });

  it('HubSpot install link stays hidden while the app is not configured', () => {
    process.env.PUBLIC_API_ENABLED = 'true';
    delete process.env.HUBSPOT_APP_CLIENT_SECRET;
    expect(hubspotInstallUrl()).toBeUndefined();
  });
});
