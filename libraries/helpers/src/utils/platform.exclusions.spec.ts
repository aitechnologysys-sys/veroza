import {
  excludedPlatforms,
  isPlatformExcluded,
  isWebhookExcludedPlatform,
  parsePlatformList,
} from '@gitroom/helpers/utils/platform.exclusions';

describe('platform exclusion lists', () => {
  const env = { ...process.env };
  afterEach(() => {
    process.env = { ...env };
  });

  it('parses comma-separated identifiers, case-insensitive, trimmed, without blanks or repeats', () => {
    expect(parsePlatformList(' YouTube , tiktok,,youtube ,LinkedIn-Page ')).toEqual([
      'youtube',
      'tiktok',
      'linkedin-page',
    ]);
    expect(parsePlatformList('')).toEqual([]);
    expect(parsePlatformList(undefined)).toEqual([]);
    expect(parsePlatformList(' , ')).toEqual([]);
  });

  it('nothing is excluded unless it is written in the list, YouTube included', () => {
    delete process.env.POSTARYX_WEBHOOKS_EXCLUDE;
    expect(excludedPlatforms('webhooks')).toEqual([]);
    expect(isWebhookExcludedPlatform('youtube')).toBe(false);

    process.env.POSTARYX_WEBHOOKS_EXCLUDE = 'tiktok';
    expect(isWebhookExcludedPlatform('youtube')).toBe(false);
    expect(isWebhookExcludedPlatform('tiktok')).toBe(true);
  });

  it('only exact identifiers match, in any case', () => {
    process.env.POSTARYX_WEBHOOKS_EXCLUDE = 'YOUTUBE, linkedin';
    expect(isWebhookExcludedPlatform('youtube')).toBe(true);
    expect(isWebhookExcludedPlatform('YouTube')).toBe(true);
    expect(isWebhookExcludedPlatform('linkedin')).toBe(true);
    expect(isWebhookExcludedPlatform('linkedin-page')).toBe(false);
    expect(isWebhookExcludedPlatform('x')).toBe(false);
    expect(isPlatformExcluded('webhooks', '')).toBe(false);
    expect(isPlatformExcluded('webhooks', null)).toBe(false);
  });
});
