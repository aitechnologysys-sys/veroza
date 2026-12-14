import 'reflect-metadata';

// Same stand-ins as post.activity.get-post.spec.ts.
const stub = (name: string) => ({ [name]: class {} });
jest.mock('@gitroom/nestjs-libraries/database/prisma/posts/posts.service', () => stub('PostsService'));
jest.mock('@gitroom/nestjs-libraries/database/prisma/notifications/notification.service', () => stub('NotificationService'));
jest.mock('@gitroom/nestjs-libraries/integrations/integration.manager', () => stub('IntegrationManager'));
jest.mock('@gitroom/nestjs-libraries/integrations/refresh.integration.service', () => stub('RefreshIntegrationService'));
jest.mock('@gitroom/nestjs-libraries/database/prisma/integrations/integration.service', () => stub('IntegrationService'));
jest.mock('@gitroom/nestjs-libraries/database/prisma/webhooks/webhooks.service', () => stub('WebhooksService'));
jest.mock('@gitroom/nestjs-libraries/database/prisma/subscriptions/subscription.service', () => stub('SubscriptionService'));

import { PostActivity } from '@gitroom/orchestrator/activities/post.activity';

describe('PostActivity and POSTARYX_ENABLE_REPEAT_POSTS', () => {
  const env = { ...process.env };
  const day = 24 * 60 * 60 * 1000;
  // queued, its date 3 days past, repeating weekly
  const anchor = new Date(Date.now() - 3 * day);
  const root = {
    id: 'post-1',
    state: 'QUEUE',
    publishDate: anchor,
    intervalInDays: 7,
    parentPostId: null as string | null,
    deletedAt: null as Date | null,
    integration: { id: 'int-1' },
  };
  const postService = {
    getPostById: jest.fn(async () => root),
    getPostsRecursively: jest.fn(async () => [root]),
  };
  const activity = new PostActivity(
    postService as any,
    {} as any,
    {} as any,
    {} as any,
    {} as any,
    {} as any,
    {} as any,
    {} as any
  );

  beforeEach(() => {
    delete process.env.BILLING_ENABLED;
    delete process.env.POSTARYX_ENABLE_REPEAT_POSTS;
  });
  afterEach(() => {
    process.env = { ...env };
  });

  it('off (unset): the workflow is told repeats are off', async () => {
    await expect(activity.isRepeatPostEnabled()).resolves.toBe(false);
  });

  it('off: the post list carries no interval, so no next occurrence is planned', async () => {
    const [post] = await activity.getPostsList('org-1', 'post-1');
    expect(post.intervalInDays).toBeNull();
    // published on its own date, not moved to the next weekly slot
    expect(new Date(post.publishDate).getTime()).toBe(anchor.getTime());
  });

  it('off: getPost keeps the stored date too', async () => {
    const post: any = await activity.getPost('org-1', 'post-1');
    expect(new Date(post.publishDate).getTime()).toBe(anchor.getTime());
  });

  it('on: the interval is kept and a late post moves to its next occurrence, as before', async () => {
    process.env.POSTARYX_ENABLE_REPEAT_POSTS = 'true';
    await expect(activity.isRepeatPostEnabled()).resolves.toBe(true);
    const [post] = await activity.getPostsList('org-1', 'post-1');
    expect(post.intervalInDays).toBe(7);
    expect(new Date(post.publishDate).getTime()).toBe(anchor.getTime() + 7 * day);
  });
});
