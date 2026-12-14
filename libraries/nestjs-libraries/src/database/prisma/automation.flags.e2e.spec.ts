/**
 * The automation flags against a real Postgres (docs/automation-feature-flags.md):
 * with the default env, a repeat interval is never stored, a post that already
 * has one shows once on the calendar, and neither a third-party pos_ token nor
 * the organization API key opens anything. With each flag on, the same calls
 * behave as before.
 * Skipped unless DB_E2E_DATABASE_URL points at a throwaway database with the
 * schema pushed (CI does this).
 */
import { randomUUID } from 'crypto';
import { PrismaClient } from '@prisma/client';
import { AuthService } from '@gitroom/helpers/auth/auth.service';
import { PostsRepository } from '@gitroom/nestjs-libraries/database/prisma/posts/posts.repository';
import { OAuthRepository } from '@gitroom/nestjs-libraries/database/prisma/oauth/oauth.repository';
import { OAuthService } from '@gitroom/nestjs-libraries/database/prisma/oauth/oauth.service';
import { OrganizationRepository } from '@gitroom/nestjs-libraries/database/prisma/organizations/organization.repository';

jest.mock('isomorphic-dompurify', () => ({
  __esModule: true,
  default: { sanitize: (s: string) => s, addHook: () => undefined },
}));

const DATABASE_URL = process.env.DB_E2E_DATABASE_URL;
const describeDb = DATABASE_URL ? describe : describe.skip;

const FLAGS = [
  'POSTARYX_ENABLE_PUBLIC_API',
  'POSTARYX_ENABLE_MCP',
  'POSTARYX_ENABLE_OAUTH_APPS',
  'POSTARYX_ENABLE_REPEAT_POSTS',
];

describeDb('automation flags (real Postgres)', () => {
  const env = { ...process.env };
  let prisma: PrismaClient;
  let posts: PostsRepository;
  let oauth: OAuthService;
  let organizations: OrganizationRepository;
  let organizationService: { getOrgByApiKey(key: string): Promise<unknown> };
  const orgIds: string[] = [];
  const userIds: string[] = [];
  const appIds: string[] = [];

  const makeOrg = async () => {
    const org = await prisma.organization.create({
      data: { name: `e2e-flags-${randomUUID()}`, apiKey: `key-${randomUUID()}` },
    });
    orgIds.push(org.id);
    return org;
  };

  const makeChannel = (organizationId: string) =>
    prisma.integration.create({
      data: {
        organizationId,
        internalId: `UC${randomUUID()}`,
        name: 'Test channel',
        providerIdentifier: 'youtube',
        type: 'social',
        token: 'access',
      },
    });

  const save = (organizationId: string, integrationId: string, inter?: number) =>
    posts.createOrUpdatePost(
      'schedule',
      organizationId,
      '2027-01-01T10:00:00',
      {
        integration: { id: integrationId },
        settings: { __type: 'youtube' },
        value: [{ content: 'weekly video', image: [] }],
      } as any,
      [],
      'WEB',
      inter
    );

  const calendar = (organizationId: string, startDate: string, endDate: string) =>
    posts.getPosts(organizationId, { startDate, endDate, customer: '' } as any);

  beforeAll(() => {
    process.env.JWT_SECRET = process.env.JWT_SECRET || 'e2e-secret';
    prisma = new PrismaClient({ datasources: { db: { url: DATABASE_URL } } });
    const wrap = { model: prisma } as any;
    posts = new PostsRepository(wrap, wrap, wrap, wrap, wrap, wrap);
    oauth = new OAuthService(new OAuthRepository(wrap, wrap, wrap));
    organizations = new OrganizationRepository(wrap, wrap, wrap);
    // the service's own check, over the real repository
    const { OrganizationService } = require('@gitroom/nestjs-libraries/database/prisma/organizations/organization.service');
    organizationService = new OrganizationService(organizations, {} as any);
  });

  beforeEach(() => {
    for (const name of FLAGS) delete process.env[name];
  });

  afterAll(async () => {
    process.env = { ...env };
    await prisma.oAuthAuthorization.deleteMany({ where: { organizationId: { in: orgIds } } });
    await prisma.oAuthApp.deleteMany({ where: { id: { in: appIds } } });
    await prisma.post.deleteMany({ where: { organizationId: { in: orgIds } } });
    await prisma.integration.deleteMany({ where: { organizationId: { in: orgIds } } });
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await prisma.organization.deleteMany({ where: { id: { in: orgIds } } });
    await prisma.$disconnect();
  });

  describe('repeating posts', () => {
    it('off: saving with an interval stores none', async () => {
      const org = await makeOrg();
      const channel = await makeChannel(org.id);
      const { posts: saved } = await save(org.id, channel.id, 7);
      const row = await prisma.post.findUnique({ where: { id: saved[0].id } });
      expect(row!.intervalInDays).toBeNull();
    });

    it('on: the interval is stored as before', async () => {
      process.env.POSTARYX_ENABLE_REPEAT_POSTS = 'true';
      const org = await makeOrg();
      const channel = await makeChannel(org.id);
      const { posts: saved } = await save(org.id, channel.id, 7);
      const row = await prisma.post.findUnique({ where: { id: saved[0].id } });
      expect(row!.intervalInDays).toBe(7);
    });

    it('a post saved with an interval earlier shows once while off, weekly while on', async () => {
      const org = await makeOrg();
      const channel = await makeChannel(org.id);
      await prisma.post.create({
        data: {
          organizationId: org.id,
          integrationId: channel.id,
          content: 'old weekly video',
          group: randomUUID(),
          publishDate: new Date('2027-01-01T10:00:00Z'),
          intervalInDays: 7,
        },
      });

      const january = () => calendar(org.id, '2027-01-01T00:00:00Z', '2027-01-31T23:59:59Z');
      const february = () => calendar(org.id, '2027-02-01T00:00:00Z', '2027-02-28T23:59:59Z');

      expect(await january()).toHaveLength(1);
      expect((await january())[0].intervalInDays).toBeNull();
      expect(await february()).toHaveLength(0);

      process.env.POSTARYX_ENABLE_REPEAT_POSTS = 'true';
      expect(await january()).toHaveLength(5);
      expect(await february()).toHaveLength(4);
    });
  });

  describe('third-party tokens and the API key', () => {
    it('a live pos_ token opens nothing while off, and resolves while on', async () => {
      const org = await makeOrg();
      const user = await prisma.user.create({
        data: {
          email: `e2e-${randomUUID()}@example.invalid`,
          providerName: 'LOCAL',
          timezone: 0,
        },
      });
      userIds.push(user.id);
      const app = await prisma.oAuthApp.create({
        data: { name: 'e2e app', redirectUrl: 'http://localhost/cb', clientId: `c-${randomUUID()}` },
      });
      appIds.push(app.id);
      const token = `pos_${randomUUID()}`;
      await prisma.oAuthAuthorization.create({
        data: {
          oauthAppId: app.id,
          userId: user.id,
          organizationId: org.id,
          accessToken: AuthService.fixedEncryption(token),
        },
      });

      expect(await oauth.getOrgByOAuthToken(token)).toBeNull();

      process.env.POSTARYX_ENABLE_OAUTH_APPS = 'true';
      expect(((await oauth.getOrgByOAuthToken(token)) as any)?.organization?.id).toBe(org.id);
    });

    it('the API key matches nothing while the public API and MCP are off', async () => {
      const org = await makeOrg();
      expect(await organizationService.getOrgByApiKey(org.apiKey!)).toBeNull();

      process.env.POSTARYX_ENABLE_PUBLIC_API = 'true';
      expect(((await organizationService.getOrgByApiKey(org.apiKey!)) as any)?.id).toBe(org.id);

      delete process.env.POSTARYX_ENABLE_PUBLIC_API;
      process.env.POSTARYX_ENABLE_MCP = 'true';
      expect(((await organizationService.getOrgByApiKey(org.apiKey!)) as any)?.id).toBe(org.id);
    });
  });
});
