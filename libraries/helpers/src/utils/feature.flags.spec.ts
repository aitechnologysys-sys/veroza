import {
  enabledFeatures,
  isAiAgentEnabled,
  isClippingEnabled,
  isPublicApiEnabled,
  isRepeatPostsEnabled,
  isWebhooksEnabled,
  isYouTubeTrendEnabled,
} from '@gitroom/helpers/utils/feature.flags';

const FLAGS = {
  PUBLIC_API_ENABLED: isPublicApiEnabled,
  AI_AGENT_ENABLED: isAiAgentEnabled,
  WEBHOOKS_ENABLED: isWebhooksEnabled,
  REPEAT_POSTS_ENABLED: isRepeatPostsEnabled,
  CLIPPING_ENABLED: isClippingEnabled,
  YOUTUBE_TREND_ENABLED: isYouTubeTrendEnabled,
};

describe('feature flags', () => {
  const saved = { ...process.env };
  beforeEach(() => {
    for (const name of Object.keys(FLAGS)) delete process.env[name];
  });
  afterAll(() => {
    process.env = saved;
  });

  it('feature flags are off unless set to "true"', () => {
    expect(enabledFeatures()).toEqual({
      publicApi: false,
      aiAgent: false,
      webhooks: false,
      repeatPosts: false,
      clipping: false,
    });
  });

  it.each(Object.entries(FLAGS))('%s turns on only with the literal "true"', (name, isEnabled) => {
    for (const value of ['1', 'TRUE', 'yes', '']) {
      process.env[name] = value;
      expect(isEnabled()).toBe(false);
    }
    process.env[name] = 'true';
    expect(isEnabled()).toBe(true);
  });

  it('enabledFeatures reports each flag on its own', () => {
    process.env.WEBHOOKS_ENABLED = 'true';
    expect(enabledFeatures()).toEqual({
      publicApi: false,
      aiAgent: false,
      webhooks: true,
      repeatPosts: false,
      clipping: false,
    });
  });
});
