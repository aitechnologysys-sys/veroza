/**
 * Features that let something other than the user in the post editor read or
 * act on a connected channel. They are OFF unless their env var is the literal
 * "true", so Google can verify our YouTube access: no API, webhook, connector
 * or agent reaches YouTube, and every upload is the user's own action.
 * See docs/feature-flags-youtube-verification.md before turning one back on.
 */
const isOn = (name: string) => process.env[name] === 'true';

/** Public API (/public/v1), MCP, the OAuth provider for outside apps, the API key and Swagger. */
export const isPublicApiEnabled = () => isOn('PUBLIC_API_ENABLED');
/** The in-app AI agent that can schedule and publish (not the editor's writing help). */
export const isAiAgentEnabled = () => isOn('AI_AGENT_ENABLED');
export const isWebhooksEnabled = () => isOn('WEBHOOKS_ENABLED');
export const isRepeatPostsEnabled = () => isOn('REPEAT_POSTS_ENABLED');
export const isClippingEnabled = () => isOn('CLIPPING_ENABLED');

export const enabledFeatures = () => ({
  publicApi: isPublicApiEnabled(),
  aiAgent: isAiAgentEnabled(),
  webhooks: isWebhooksEnabled(),
  repeatPosts: isRepeatPostsEnabled(),
  clipping: isClippingEnabled(),
});

export type EnabledFeatures = ReturnType<typeof enabledFeatures>;
