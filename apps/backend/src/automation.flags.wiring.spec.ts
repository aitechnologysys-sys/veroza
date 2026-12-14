/**
 * The backend's Nest modules cannot be loaded under jest (several ESM-only
 * dependencies), so this reads their source instead: every controller that
 * belongs to an automation flag must be listed only inside
 * `whenEnabled('<flag>', [...])`, so it is not mounted while the flag is off.
 * `whenEnabled` itself is tested in libraries/helpers. The routes are also
 * checked live against a running backend, see docs/automation-feature-flags.md.
 */
import { readFileSync } from 'fs';
import { join } from 'path';

const root = join(__dirname, '..', '..', '..');
const source = (path: string) => readFileSync(join(root, path), 'utf8');

/** Every `whenEnabled('flag', [ A, B ])` block in the file, as flag -> names */
const gatedBlocks = (code: string) => {
  const found: Record<string, string[]> = {};
  const re = /whenEnabled\(\s*'(\w+)',\s*\[([^\]]*)\]/g;
  for (const m of code.matchAll(re)) {
    const names = m[2]
      .replace(/\/\/[^\n]*/g, '')
      .split(',')
      .map((n) => n.trim())
      .filter(Boolean);
    found[m[1]] = [...(found[m[1]] || []), ...names];
  }
  return found;
};

/** Mentions of `name` as an identifier, outside imports and middleware wiring */
const usesOutsideImports = (code: string, name: string) =>
  code
    .replace(/^import[\s\S]*?from\s+'[^']+';/gm, '')
    .split('\n')
    // attaching middleware to a controller that is not mounted does nothing
    .filter((line) => !line.includes('.forRoutes('))
    .join('\n')
    .match(new RegExp(`\\b${name}\\b`, 'g'))?.length || 0;

export const expectGated = (path: string, flag: string, names: string[]) => {
  const code = source(path);
  const blocks = gatedBlocks(code);
  for (const name of names) {
    expect({ name, flag: blocks[flag]?.includes(name) }).toEqual({
      name,
      flag: true,
    });
    // listed once, inside the gate, and nowhere else
    expect({ name, uses: usesOutsideImports(code, name) }).toEqual({
      name,
      uses: 1,
    });
  }
};

describe('automation flags: controllers are only mounted through their flag', () => {
  it('public API (/public/v1) and the API-key routes (/enterprise)', () => {
    expectGated('apps/backend/src/public-api/public.api.module.ts', 'publicApi', [
      'PublicIntegrationsController',
    ]);
    expectGated('apps/backend/src/api/api.module.ts', 'publicApi', [
      'EnterpriseController',
    ]);
  });

  it('MCP: the server is only started with the flag, and its widgets go with it', () => {
    const main = source('apps/backend/src/main.ts');
    expect(main.match(/startMcp\(/g)).toHaveLength(1);
    expect(main).toMatch(/if \(isMcpEnabled\(\)\) \{\s*await startMcp\(app\);\s*\}/);
    expectGated('apps/backend/src/api/api.module.ts', 'mcp', [
      'MediaWidgetController',
      'ClippingWidgetController',
    ]);
  });

  it('third-party OAuth provider (/oauth, /user/oauth-app, /user/approved-apps)', () => {
    expectGated('apps/backend/src/api/api.module.ts', 'oauthApps', [
      'OAuthController',
      'OAuthAppController',
      'ApprovedAppsController',
      'OAuthAuthorizedController',
    ]);
  });

  it('API key: /user/self hides it and rotate is 404 unless the public API or MCP is on', () => {
    const users = source('apps/backend/src/api/routes/users.controller.ts');
    expect(users).toMatch(/publicApi:\s*isApiKeyEnabled\(\) &&/);
    expect(users).toMatch(
      /async rotateApiKey\([\s\S]*?\) \{\s*if \(!isApiKeyEnabled\(\)\) \{\s*throw new NotFoundException\(\);/
    );
    const callback = source('apps/backend/src/api/routes/no.auth.integrations.controller.ts');
    expect(callback).toMatch(/if \(webhookUrl && isApiKeyEnabled\(\)\)/);
  });

  it('AI agent: /copilot/agent, /copilot/list, /copilot/:thread/list and /public/agent 404 when off', () => {
    const copilot = source('apps/backend/src/api/routes/copilot.controller.ts');
    for (const method of ['agent', 'getMessagesList', 'getList']) {
      expect({
        method,
        guarded: new RegExp(
          `async ${method}\\([\\s\\S]*?\\) \\{\\s*requireAiAgent\\(\\);`
        ).test(copilot),
      }).toEqual({ method, guarded: true });
    }
    // the editor's writing helper stays
    const chat = copilot.slice(copilot.indexOf('chatAgent('), copilot.indexOf("@Post('/agent')"));
    expect(chat.length).toBeGreaterThan(0);
    expect(chat).not.toContain('requireAiAgent');
    expect(copilot).toMatch(
      /const requireAiAgent = \(\) => \{\s*if \(!isAiAgentEnabled\(\)\) \{\s*throw new NotFoundException\(\);/
    );
    const publicRoutes = source('apps/backend/src/api/routes/public.controller.ts');
    expect(publicRoutes).toMatch(
      /async createAgent\([\s\S]*?\) \{[^}]*?if \(!isAiAgentEnabled\(\)\) \{\s*throw new NotFoundException\(\);/
    );
  });

  it('webhooks: /webhooks is only mounted with the flag', () => {
    expectGated('apps/backend/src/api/api.module.ts', 'webhooks', ['WebhookController']);
  });

  it('repeat posts: createPost refuses an interval before saving anything', () => {
    const service = source('libraries/nestjs-libraries/src/database/prisma/posts/posts.service.ts');
    expect(service).toMatch(
      /async createPost\([\s\S]*?\): Promise<any\[\]> \{\s*\/\/[^\n]*\n\s*\/\/[^\n]*\n\s*if \(body\.inter && !isRepeatPostsEnabled\(\)\) \{\s*throw new BadRequestException/
    );
  });

  it('clipping: /clipping is only mounted with the flag', () => {
    expectGated('apps/backend/src/api/api.module.ts', 'clipping', ['ClippingController']);
  });
});
