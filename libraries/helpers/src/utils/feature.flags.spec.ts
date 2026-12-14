import {
  FEATURE_FLAGS,
  featureFlagsForClient,
  isApiKeyEnabled,
  isFeatureEnabled,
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
  });

  it('every flag is off when its variable is unset', () => {
    for (const flag of flags) expect(isFeatureEnabled(flag)).toBe(false);
    expect(Object.values(featureFlagsForClient()).every((v) => v === false)).toBe(true);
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
});
