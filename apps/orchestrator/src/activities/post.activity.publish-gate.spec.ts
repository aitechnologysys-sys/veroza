import 'reflect-metadata';

// The services PostActivity injects pull in ESM-only packages the unit Jest
// config cannot load; the publish path uses only the stand-ins passed below.
const stub = (name: string) => ({ [name]: class {} });
jest.mock('@gitroom/nestjs-libraries/database/prisma/posts/posts.service', () => stub('PostsService'));
jest.mock('@gitroom/nestjs-libraries/database/prisma/notifications/notification.service', () => stub('NotificationService'));
jest.mock('@gitroom/nestjs-libraries/integrations/integration.manager', () => stub('IntegrationManager'));
jest.mock('@gitroom/nestjs-libraries/integrations/refresh.integration.service', () => stub('RefreshIntegrationService'));
jest.mock('@gitroom/nestjs-libraries/database/prisma/integrations/integration.service', () => stub('IntegrationService'));
jest.mock('@gitroom/nestjs-libraries/database/prisma/webhooks/webhooks.service', () => stub('WebhooksService'));
jest.mock('@gitroom/nestjs-libraries/database/prisma/subscriptions/subscription.service', () => stub('SubscriptionService'));

import { PostActivity } from '@gitroom/orchestrator/activities/post.activity';
import { BadBody } from '@gitroom/nestjs-libraries/integrations/social.abstract';

describe('PostActivity publish gate', () => {
  const saved = {
    repeat: process.env.REPEAT_POSTS_ENABLED,
    billing: process.env.BILLING_ENABLED,
  };
  beforeEach(() => {
    delete process.env.REPEAT_POSTS_ENABLED;
    delete process.env.BILLING_ENABLED;
  });
  afterAll(() => {
    const restore = (name: string, value?: string) =>
      value === undefined ? delete process.env[name] : (process.env[name] = value);
    restore('REPEAT_POSTS_ENABLED', saved.repeat);
    restore('BILLING_ENABLED', saved.billing);
  });

  const build = (providerIdentifier: string) => {
    const provider = {
      editor: 'normal',
      postPending: jest.fn(async () => [{ id: 'p1', status: 'pending' }]),
      post: jest.fn(async () => [{ id: 'p1', postId: 'remote1' }]),
    };
    const postService = {
      updateTags: jest.fn(async (_org: string, posts: any[]) => posts),
      updateMedia: jest.fn(async () => []),
      waitsForClient: jest.fn(async () => false),
    };
    const integrationManager = { getSocialIntegration: jest.fn(() => provider) };
    const activity = new PostActivity(
      postService as any,
      {} as any,
      integrationManager as any,
      { decryptTokens: async (channel: unknown) => channel } as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any
    );
    const integration = { providerIdentifier, organizationId: 'org1', internalId: 'ch1', token: 't' } as any;
    const publish = (post: Record<string, unknown>) =>
      activity.postSocialPending(integration, [
        { id: 'p1', content: 'hello', settings: '{}', image: '[]', state: 'QUEUE', ...post } as any,
      ]);
    return { provider, publish, activity, integration, postService };
  };

  it.each(['API', 'CLI', 'MCP'])('a YouTube post created through %s is refused before any upload', async (creationMethod) => {
    const { provider, publish } = build('youtube');

    const run = publish({ creationMethod });

    await expect(run).rejects.toBeInstanceOf(BadBody);
    await expect(run).rejects.toThrow('not published to YouTube');
    expect(provider.postPending).not.toHaveBeenCalled();
  });

  it('the older workflows (postSocial) are refused too', async () => {
    const { provider, activity, integration } = build('youtube');

    await expect(
      activity.postSocial(integration, [{ id: 'p1', content: '', settings: '{}', image: '[]', creationMethod: 'API' } as any])
    ).rejects.toBeInstanceOf(BadBody);
    expect(provider.post).not.toHaveBeenCalled();
  });

  it.each(['WEB', 'AUTOPOST', 'UNKNOWN'])('a YouTube post created as %s publishes as today', async (creationMethod) => {
    const { provider, publish } = build('youtube');

    await publish({ creationMethod });

    expect(provider.postPending).toHaveBeenCalledTimes(1);
  });

  it('other platforms publish API posts as today', async () => {
    const { provider, publish } = build('x');

    await publish({ creationMethod: 'API' });

    expect(provider.postPending).toHaveBeenCalledTimes(1);
  });

  it('a repeat (post no longer QUEUE) is refused while repeats are off', async () => {
    const { provider, publish } = build('x');

    await expect(publish({ creationMethod: 'WEB', intervalInDays: 7, state: 'PUBLISHED' })).rejects.toThrow(
      'Repeat posts are turned off'
    );
    expect(provider.postPending).not.toHaveBeenCalled();
  });

  it('the first run of a repeating post still publishes while repeats are off', async () => {
    const { provider, publish } = build('x');

    await publish({ creationMethod: 'WEB', intervalInDays: 7, state: 'QUEUE' });

    expect(provider.postPending).toHaveBeenCalledTimes(1);
  });

  it('a post that went back to draft is never sent, in the current and the older workflows', async () => {
    const { provider, publish, activity, integration } = build('x');

    await expect(publish({ state: 'DRAFT' })).rejects.toThrow('went back to draft');
    await expect(
      activity.postSocial(integration, [{ id: 'p1', content: '', settings: '{}', image: '[]', state: 'DRAFT' } as any])
    ).rejects.toBeInstanceOf(BadBody);

    expect(provider.postPending).not.toHaveBeenCalled();
    expect(provider.post).not.toHaveBeenCalled();
  });

  it('a post the client did not approve is never sent, even when it is on the schedule', async () => {
    const { provider, publish, activity, integration, postService } = build('x');
    postService.waitsForClient.mockResolvedValue(true);

    await expect(publish({ state: 'QUEUE' })).rejects.toThrow('waiting for client approval');
    await expect(
      activity.postSocial(integration, [{ id: 'p1', content: '', settings: '{}', image: '[]', state: 'QUEUE' } as any])
    ).rejects.toBeInstanceOf(BadBody);

    expect(postService.waitsForClient).toHaveBeenCalledWith('p1');
    expect(provider.postPending).not.toHaveBeenCalled();
    expect(provider.post).not.toHaveBeenCalled();
  });

  it('a repeat publishes as today while repeats are on', async () => {
    process.env.REPEAT_POSTS_ENABLED = 'true';
    const { provider, publish } = build('x');

    await publish({ creationMethod: 'WEB', intervalInDays: 7, state: 'PUBLISHED' });

    expect(provider.postPending).toHaveBeenCalledTimes(1);
  });
});
