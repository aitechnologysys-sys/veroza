/**
 * Features that let something other than a person in the post editor read
 * channel data or publish. They are OFF unless their variable is exactly
 * 'true': an unset or misspelled variable keeps them off.
 *
 * Why they are off: the YouTube API Services Developer Policies do not allow
 * an API service that gives third parties access to YouTube data or actions
 * (III.I.15), require the user's prior, specific consent to each action
 * (III.I.2, III.C.3) and forbid downloading YouTube content (III.E.1). These
 * features are switched off for every platform, not only YouTube, so turning
 * one back on is a deliberate decision that needs a YouTube exclusion first.
 *
 * The code behind each flag is kept; the flag decides whether its routes are
 * mounted, its UI is shown and its background work runs.
 * See docs/automation-feature-flags.md.
 */
import { excludedPlatforms } from '@gitroom/helpers/utils/platform.exclusions';

const on = (name: string) => process.env[name] === 'true';

export const FEATURE_FLAGS = {
  publicApi: 'POSTARYX_ENABLE_PUBLIC_API',
  mcp: 'POSTARYX_ENABLE_MCP',
  oauthApps: 'POSTARYX_ENABLE_OAUTH_APPS',
  aiAgent: 'POSTARYX_ENABLE_AI_AGENT',
  webhooks: 'POSTARYX_ENABLE_WEBHOOKS',
  repeatPosts: 'POSTARYX_ENABLE_REPEAT_POSTS',
  clipping: 'POSTARYX_ENABLE_CLIPPING',
} as const;

export type FeatureFlag = keyof typeof FEATURE_FLAGS;

export const isFeatureEnabled = (flag: FeatureFlag) => on(FEATURE_FLAGS[flag]);

/** /public/v1, the API-key routes (/enterprise) */
export const isPublicApiEnabled = () => isFeatureEnabled('publicApi');
/** The MCP server (/mcp, /mcp-oauth*, /sse, /message, .well-known) */
export const isMcpEnabled = () => isFeatureEnabled('mcp');
/** Postaryx as an OAuth provider for third-party apps (pos_ tokens) */
export const isOAuthAppsEnabled = () => isFeatureEnabled('oauthApps');
/** The in-app AI agent (/agents, /copilot/agent) */
export const isAiAgentEnabled = () => isFeatureEnabled('aiAgent');
/** Outgoing webhooks sent when a post publishes */
export const isWebhooksEnabled = () => isFeatureEnabled('webhooks');
/** Repeating posts (intervalInDays) */
export const isRepeatPostsEnabled = () => isFeatureEnabled('repeatPosts');
/** Clipping (cutting clips from a video URL, including YouTube) */
export const isClippingEnabled = () => isFeatureEnabled('clipping');
/** The organization API key is only useful to the public API and MCP */
export const isApiKeyEnabled = () => isPublicApiEnabled() || isMcpEnabled();

/**
 * `items` when the flag is on, otherwise nothing. Used to mount controllers
 * (Nest reads the list once, when the module file loads) and to build tool
 * lists, so a feature that is off is never registered at all.
 */
export const whenEnabled = <T>(flag: FeatureFlag, items: T[]): T[] =>
  isFeatureEnabled(flag) ? items : [];

/** What the frontend needs, read at request time from the same env */
export const featureFlagsForClient = () => ({
  publicApi: isPublicApiEnabled(),
  mcp: isMcpEnabled(),
  oauthApps: isOAuthAppsEnabled(),
  aiAgent: isAiAgentEnabled(),
  webhooks: isWebhooksEnabled(),
  repeatPosts: isRepeatPostsEnabled(),
  clipping: isClippingEnabled(),
  // platforms whose channels the webhook picker hides (platform.exclusions.ts)
  webhooksExclude: excludedPlatforms('webhooks'),
});

export type ClientFeatureFlags = ReturnType<typeof featureFlagsForClient>;

export const WEBHOOKS_YOUTUBE_WARNING =
  'Webhooks are enabled for YouTube – this breaks YouTube API policy III.I.15';

/**
 * Settings that re-open a path the YouTube review was told is closed. Each
 * service logs these at startup so a misconfigured .env is visible at once.
 */
export const automationPolicyWarnings = (): string[] => {
  const warnings: string[] = [];
  if (isWebhooksEnabled() && !excludedPlatforms('webhooks').includes('youtube')) {
    warnings.push(WEBHOOKS_YOUTUBE_WARNING);
  }
  return warnings;
};

export const logAutomationPolicyWarnings = (
  warn: (message: string) => void = (message) => console.warn(message)
) => {
  const warnings = automationPolicyWarnings();
  warnings.forEach((message) => warn(message));
  return warnings;
};
