/**
 * Per-platform exclusions for automation features: a feature that is switched
 * on (feature.flags.ts) still skips every platform named in its exclusion
 * list.
 *
 * Each list is a comma-separated env variable of provider identifiers, the
 * same values as Integration.providerIdentifier ("youtube", "tiktok",
 * "linkedin-page"). Matching is case-insensitive and spaces around names are
 * ignored. Nothing is excluded unless it is written in the list: YouTube is
 * deliberately NOT hard-coded, so production must set it explicitly (the
 * startup warning in feature.flags.ts says so when it is missing).
 *
 * To give another feature its own list, add it to PLATFORM_EXCLUSIONS and
 * call isPlatformExcluded with its key.
 * See docs/internal/automation-switch-off.md.
 */
export const PLATFORM_EXCLUSIONS = {
  webhooks: 'POSTARYX_WEBHOOKS_EXCLUDE',
} as const;

export type PlatformExclusion = keyof typeof PLATFORM_EXCLUSIONS;

/** "YouTube, tiktok,,youtube " -> ["youtube", "tiktok"] */
export const parsePlatformList = (value?: string | null): string[] => [
  ...new Set(
    (value || '')
      .split(',')
      .map((p) => p.trim().toLowerCase())
      .filter(Boolean)
  ),
];

/** The platforms excluded from a feature, read from env on every call */
export const excludedPlatforms = (feature: PlatformExclusion): string[] =>
  parsePlatformList(process.env[PLATFORM_EXCLUSIONS[feature]]);

/** True when this provider is in the feature's exclusion list */
export const isPlatformExcluded = (
  feature: PlatformExclusion,
  providerIdentifier?: string | null
): boolean =>
  !!providerIdentifier &&
  excludedPlatforms(feature).includes(providerIdentifier.trim().toLowerCase());

/** Outgoing webhooks are never sent for posts on these platforms */
export const isWebhookExcludedPlatform = (providerIdentifier?: string | null) =>
  isPlatformExcluded('webhooks', providerIdentifier);
