import 'reflect-metadata';

// The services PostActivity injects pull in ESM-only packages the unit Jest
// config cannot load; sendWebhooks uses only the stand-ins passed below.
const stub = (name: string) => ({ [name]: class {} });
jest.mock('@gitroom/nestjs-libraries/database/prisma/posts/posts.service', () => stub('PostsService'));
jest.mock('@gitroom/nestjs-libraries/database/prisma/notifications/notification.service', () => stub('NotificationService'));
jest.mock('@gitroom/nestjs-libraries/integrations/integration.manager', () => stub('IntegrationManager'));
jest.mock('@gitroom/nestjs-libraries/integrations/refresh.integration.service', () => stub('RefreshIntegrationService'));
jest.mock('@gitroom/nestjs-libraries/database/prisma/integrations/integration.service', () => stub('IntegrationService'));
jest.mock('@gitroom/nestjs-libraries/database/prisma/webhooks/webhooks.service', () => stub('WebhooksService'));
jest.mock('@gitroom/nestjs-libraries/database/prisma/subscriptions/subscription.service', () => stub('SubscriptionService'));

import { PostActivity } from '@gitroom/orchestrator/activities/post.activity';

describe('PostActivity.sendWebhooks', () => {
  const saved = process.env.WEBHOOKS_ENABLED;
  const realFetch = global.fetch;
  afterEach(() => {
    global.fetch = realFetch;
    if (saved === undefined) delete process.env.WEBHOOKS_ENABLED;
    else process.env.WEBHOOKS_ENABLED = saved;
  });

  const build = () => {
    const webhookService = {
      getWebhooks: jest.fn(async () => [{ url: 'https://hooks.example.com/a', integrations: [] }]),
    };
    const postService = { getPostByForWebhookId: jest.fn(async () => ({ id: 'p1' })) };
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
    const fetch = jest.fn(async () => ({ ok: true }));
    global.fetch = fetch as any;
    return { activity, webhookService, fetch };
  };

  it('no webhook is called while webhooks are off', async () => {
    delete process.env.WEBHOOKS_ENABLED;
    const { activity, webhookService, fetch } = build();

    await activity.sendWebhooks('p1', 'org1', 'int1');

    expect(webhookService.getWebhooks).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
  });

  it('webhooks are called as today while webhooks are on', async () => {
    process.env.WEBHOOKS_ENABLED = 'true';
    const { activity, fetch } = build();

    await activity.sendWebhooks('p1', 'org1', 'int1');

    expect(fetch).toHaveBeenCalledWith(
      'https://hooks.example.com/a',
      expect.objectContaining({ method: 'POST', body: JSON.stringify({ id: 'p1' }) })
    );
  });
});

describe('PostActivity.repeatPostsAllowed', () => {
  const saved = process.env.REPEAT_POSTS_ENABLED;
  afterEach(() => {
    if (saved === undefined) delete process.env.REPEAT_POSTS_ENABLED;
    else process.env.REPEAT_POSTS_ENABLED = saved;
  });
  const activity = () =>
    new PostActivity({} as any, {} as any, {} as any, {} as any, {} as any, {} as any, {} as any, {} as any);

  it('repeatPostsAllowed reflects the flag', async () => {
    delete process.env.REPEAT_POSTS_ENABLED;
    expect(await activity().repeatPostsAllowed()).toBe(false);

    process.env.REPEAT_POSTS_ENABLED = 'true';
    expect(await activity().repeatPostsAllowed()).toBe(true);
  });
});
