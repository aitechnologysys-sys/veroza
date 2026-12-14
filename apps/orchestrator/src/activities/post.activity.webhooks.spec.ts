import 'reflect-metadata';

// Same stand-ins as post.activity.get-post.spec.ts: the injected services pull
// in ESM-only packages the unit Jest config cannot load.
const stub = (name: string) => ({ [name]: class {} });
jest.mock('@gitroom/nestjs-libraries/database/prisma/posts/posts.service', () => stub('PostsService'));
jest.mock('@gitroom/nestjs-libraries/database/prisma/notifications/notification.service', () => stub('NotificationService'));
jest.mock('@gitroom/nestjs-libraries/integrations/integration.manager', () => stub('IntegrationManager'));
jest.mock('@gitroom/nestjs-libraries/integrations/refresh.integration.service', () => stub('RefreshIntegrationService'));
jest.mock('@gitroom/nestjs-libraries/database/prisma/integrations/integration.service', () => stub('IntegrationService'));
jest.mock('@gitroom/nestjs-libraries/database/prisma/webhooks/webhooks.service', () => stub('WebhooksService'));
jest.mock('@gitroom/nestjs-libraries/database/prisma/subscriptions/subscription.service', () => stub('SubscriptionService'));

import { PostActivity } from '@gitroom/orchestrator/activities/post.activity';

describe('PostActivity.sendWebhooks follows POSTARYX_ENABLE_WEBHOOKS', () => {
  const env = { ...process.env };
  const realFetch = global.fetch;
  const fetchMock = jest.fn(async () => new Response('ok'));
  const webhookService = {
    getWebhooks: jest.fn(async () => [
      { url: 'https://hooks.example/1', integrations: [] },
    ]),
  };
  let provider: string | undefined = 'youtube';
  const postService = {
    // the repository returns a list of rows (normally one)
    getPostByForWebhookId: jest.fn(async () => [
      {
        id: 'post-1',
        content: 'hello',
        releaseURL: 'https://www.youtube.com/watch?v=abc',
        integration: provider ? { id: 'int-1', providerIdentifier: provider } : null,
      },
    ]),
  };
  const activity = new PostActivity(
    postService as any,
    {} as any,
    {} as any,
    {} as any,
    {} as any,
    webhookService as any,
    {} as any,
    {} as any
  );

  beforeEach(() => {
    global.fetch = fetchMock as any;
  });
  afterEach(() => {
    provider = 'youtube';
    process.env = { ...env };
    global.fetch = realFetch;
    jest.clearAllMocks();
  });

  it('off (unset): nothing is looked up and nothing is sent', async () => {
    delete process.env.POSTARYX_ENABLE_WEBHOOKS;
    await activity.sendWebhooks('post-1', 'org-1', 'int-1');
    expect(webhookService.getWebhooks).not.toHaveBeenCalled();
    expect(postService.getPostByForWebhookId).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('on: the post is sent to every matching webhook, as before', async () => {
    process.env.POSTARYX_ENABLE_WEBHOOKS = 'true';
    delete process.env.POSTARYX_WEBHOOKS_EXCLUDE;
    await activity.sendWebhooks('post-1', 'org-1', 'int-1');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect((fetchMock.mock.calls[0] as any[])[0]).toBe('https://hooks.example/1');
  });

  describe('POSTARYX_WEBHOOKS_EXCLUDE', () => {
    beforeEach(() => {
      process.env.POSTARYX_ENABLE_WEBHOOKS = 'true';
    });

    it('an excluded platform sends nothing', async () => {
      process.env.POSTARYX_WEBHOOKS_EXCLUDE = 'tiktok, YouTube';
      await activity.sendWebhooks('post-1', 'org-1', 'int-1');
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it('a platform not in the list still sends', async () => {
      process.env.POSTARYX_WEBHOOKS_EXCLUDE = 'youtube';
      provider = 'x';
      await activity.sendWebhooks('post-1', 'org-1', 'int-1');
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it('youtube is not excluded unless it is listed', async () => {
      process.env.POSTARYX_WEBHOOKS_EXCLUDE = 'tiktok';
      await activity.sendWebhooks('post-1', 'org-1', 'int-1');
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it('no post found: nothing is sent (fails closed)', async () => {
      process.env.POSTARYX_WEBHOOKS_EXCLUDE = 'youtube';
      provider = 'x';
      postService.getPostByForWebhookId.mockResolvedValueOnce([]);
      await activity.sendWebhooks('post-1', 'org-1', 'int-1');
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it('a post whose platform is unknown is not sent (fails closed)', async () => {
      process.env.POSTARYX_WEBHOOKS_EXCLUDE = 'youtube';
      provider = undefined;
      await activity.sendWebhooks('post-1', 'org-1', 'int-1');
      expect(fetchMock).not.toHaveBeenCalled();
    });
  });
});
