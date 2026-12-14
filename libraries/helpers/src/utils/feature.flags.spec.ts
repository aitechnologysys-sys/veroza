import {
  FEATURE_FLAGS,
  featureFlagsForClient,
  isApiKeyEnabled,
  isFeatureEnabled,
  automationPolicyWarnings,
  logAutomationPolicyWarnings,
  WEBHOOKS_YOUTUBE_WARNING,
  whenEnabled,
  type FeatureFlag,
} from './feature.flags';

const flags = Object.keys(FEATURE_FLAGS) as FeatureFlag[];

describe('feature flags', () => {
  const saved = { ...process.env };
  afterEach(() => {
    process.env = { ...saved };
  });
  beforeEach(() => {
    for (const name of Object.values(FEATURE_FLAGS)) delete process.env[name];
    delete process.env.POSTARYX_WEBHOOKS_EXCLUDE;
  });

  it('every flag is off when its variable is unset', () => {
    for (const flag of flags) expect(isFeatureEnabled(flag)).toBe(false);
    const { webhooksExclude, ...client } = featureFlagsForClient();
    expect(Object.values(client).every((v) => v === false)).toBe(true);
    expect(webhooksExclude).toEqual([]);
    expect(isApiKeyEnabled()).toBe(false);
  });

  it.each(['1', 'TRUE', 'yes', 'true ', ''])('"%s" does not turn a flag on', (value) => {
    for (const flag of flags) {
      process.env[FEATURE_FLAGS[flag]] = value;
      expect(isFeatureEnabled(flag)).toBe(false);
    }
  });

  it('only the exact string "true" turns a flag on, and only that flag', () => {
    for (const flag of flags) {
      process.env[FEATURE_FLAGS[flag]] = 'true';
      for (const other of flags) {
        expect(isFeatureEnabled(other)).toBe(other === flag);
      }
      delete process.env[FEATURE_FLAGS[flag]];
    }
  });

  it('the API key is usable when the public API or MCP is on', () => {
    process.env.POSTARYX_ENABLE_PUBLIC_API = 'true';
    expect(isApiKeyEnabled()).toBe(true);
    delete process.env.POSTARYX_ENABLE_PUBLIC_API;
    process.env.POSTARYX_ENABLE_MCP = 'true';
    expect(isApiKeyEnabled()).toBe(true);
  });

  it('whenEnabled returns the items only while the flag is on', () => {
    expect(whenEnabled('webhooks', ['a', 'b'])).toEqual([]);
    process.env.POSTARYX_ENABLE_WEBHOOKS = 'true';
    expect(whenEnabled('webhooks', ['a', 'b'])).toEqual(['a', 'b']);
    expect(whenEnabled('mcp', ['a'])).toEqual([]);
  });

  describe('startup policy warning', () => {
    it('warns when webhooks are on and youtube is not excluded', () => {
      process.env.POSTARYX_ENABLE_WEBHOOKS = 'true';
      expect(automationPolicyWarnings()).toEqual([WEBHOOKS_YOUTUBE_WARNING]);

      process.env.POSTARYX_WEBHOOKS_EXCLUDE = 'tiktok, x';
      expect(automationPolicyWarnings()).toEqual([WEBHOOKS_YOUTUBE_WARNING]);
    });

    it('is quiet when youtube is excluded, in any case or position', () => {
      process.env.POSTARYX_ENABLE_WEBHOOKS = 'true';
      process.env.POSTARYX_WEBHOOKS_EXCLUDE = 'tiktok, YouTube ';
      expect(automationPolicyWarnings()).toEqual([]);
    });

    it('is quiet while webhooks are off, whatever the list says', () => {
      expect(automationPolicyWarnings()).toEqual([]);
      process.env.POSTARYX_WEBHOOKS_EXCLUDE = 'tiktok';
      expect(automationPolicyWarnings()).toEqual([]);
    });

    it('logs the exact message through the given logger', () => {
      process.env.POSTARYX_ENABLE_WEBHOOKS = 'true';
      const warn = jest.fn();
      logAutomationPolicyWarnings(warn);
      expect(warn).toHaveBeenCalledTimes(1);
      expect(warn).toHaveBeenCalledWith(
        'Webhooks are enabled for YouTube \u2013 this breaks YouTube API policy III.I.15'
      );
    });

    it('client flags carry the parsed exclusion list', () => {
      process.env.POSTARYX_WEBHOOKS_EXCLUDE = ' YouTube,tiktok ';
      expect(featureFlagsForClient().webhooksExclude).toEqual(['youtube', 'tiktok']);
    });
  });
});
