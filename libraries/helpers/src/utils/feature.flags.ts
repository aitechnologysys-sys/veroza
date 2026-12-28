/**
 * Features that let something other than the user in the post editor read or
 * act on a connected channel. They are OFF unless their env var is the literal
 * "true". YouTube is never available to them, whatever the flag; the publish
 * activity also refuses YouTube posts made outside the editor, and repeats
 * while repeats are off. See docs/feature-flags-youtube-verification.md.
 */
const isOn = (name: string) => process.env[name] === 'true';

/** Public API (/public/v1), MCP, the OAuth provider for outside apps, the API key and Swagger. */
export const isPublicApiEnabled = () => isOn('PUBLIC_API_ENABLED');
/** The in-app AI agent that can schedule and publish (not the editor's writing help). */
export const isAiAgentEnabled = () => isOn('AI_AGENT_ENABLED');
export const isWebhooksEnabled = () => isOn('WEBHOOKS_ENABLED');
export const isRepeatPostsEnabled = () => isOn('REPEAT_POSTS_ENABLED');
export const isClippingEnabled = () => isOn('CLIPPING_ENABLED');

/**
 * The rise or fall beside YouTube's numbers. We calculate it, and YouTube's
 * policy (III.E.4.h) asks for permission or a clear note before that is shown.
 */
export const isYouTubeTrendEnabled = () => isOn('YOUTUBE_TREND_ENABLED');

export const enabledFeatures = () => ({
  publicApi: isPublicApiEnabled(),
  aiAgent: isAiAgentEnabled(),
  webhooks: isWebhooksEnabled(),
  repeatPosts: isRepeatPostsEnabled(),
  clipping: isClippingEnabled(),
});

export type EnabledFeatures = ReturnType<typeof enabledFeatures>;
