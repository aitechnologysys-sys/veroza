/**
 * Guard: with the default env (every automation flag unset), nothing but a
 * person in the post editor can schedule or publish a post, on YouTube or any
 * other platform (docs/automation-feature-flags.md).
 *
 * It finds every call that can create, schedule or publish a post, or start a
 * post workflow, in the server code, and fails on any call site that is not
 * listed below. Each listed site is one of:
 *   - a user action in the app (the post editor, moving a post on the calendar);
 *   - a caller that only ever saves drafts (which never publish);
 *   - a caller behind an automation flag, whose gate is checked here too, so
 *     it is unreachable while that flag is off.
 * A new call site has to be added here with its reason, which is the point:
 * whoever adds it has to decide which of the three it is.
 */
import { execSync } from 'child_process';
import { readFileSync } from 'fs';
import { join } from 'path';
import { FEATURE_FLAGS, isFeatureEnabled, type FeatureFlag } from '@gitroom/helpers/utils/feature.flags';

const root = join(__dirname, '..', '..', '..');
const read = (path: string) => readFileSync(join(root, path), 'utf8');

// calls that save a post as scheduled, publish it, or (re)start its workflow
const PUBLISH_CALL =
  /\.(createPost|createOrUpdatePost|startWorkflow|changePostStatus|changeDate|updatePostSettings)\(|workflow\.(start|signalWithStart)\(\s*'postWorkflow|startChild\(\s*postWorkflow/g;

type Site = { file: string; count: number; why: string };

const USER_ACTION = 'a user action in the app';
const DRAFTS_ONLY = 'saves drafts only';

const ALLOWED: Site[] = [
  // --- the app ---
  { file: 'apps/backend/src/api/routes/posts.controller.ts', count: 2, why: `${USER_ACTION}: POST /posts (the post editor) and PUT /posts/:id/date (moving a post on the calendar)` },
  { file: 'libraries/nestjs-libraries/src/database/prisma/posts/posts.service.ts', count: 8, why: 'the service behind the routes and callers listed here (createPost, changeDate, changePostStatus, updatePostSettings, generatePostsDraft, and startWorkflow, which starts the workflow of a post they saved); it has no entry point of its own' },
  { file: 'apps/orchestrator/src/activities/post.activity.ts', count: 1, why: 'the missing-post sweep: re-pokes the workflow of a post a user already scheduled, it never schedules anything new' },
  // --- drafts only ---
  { file: 'libraries/nestjs-libraries/src/database/prisma/autopost/autopost.service.ts', count: 1, why: `RSS autopost, ${DRAFTS_ONLY}` },
  { file: 'libraries/nestjs-libraries/src/database/prisma/clipping/clipping.service.ts', count: 1, why: `clipping results, ${DRAFTS_ONLY} (and clipping is behind POSTARYX_ENABLE_CLIPPING)` },
  // --- behind a flag (gates checked below) ---
  { file: 'apps/backend/src/public-api/routes/v1/public.integrations.controller.ts', count: 3, why: 'public API, behind POSTARYX_ENABLE_PUBLIC_API' },
  { file: 'libraries/nestjs-libraries/src/chat/tools/integration.schedule.post.ts', count: 1, why: 'agent / MCP tool, behind POSTARYX_ENABLE_AI_AGENT and POSTARYX_ENABLE_MCP' },
  { file: 'libraries/nestjs-libraries/src/chat/tools/post.settings.tool.ts', count: 1, why: 'agent / MCP tool, behind POSTARYX_ENABLE_AI_AGENT and POSTARYX_ENABLE_MCP' },
];

// every post workflow version starts its next repeat occurrence; that branch
// is behind POSTARYX_ENABLE_REPEAT_POSTS (repeat.post.flag.spec.ts)
const WORKFLOW_DIR = 'apps/orchestrator/src/workflows/post-workflows/';

const serverFiles = () =>
  execSync(
    "git ls-files --cached --others --exclude-standard 'apps/backend/src/**.ts' 'apps/orchestrator/src/**.ts' 'apps/commands/**.ts' 'libraries/nestjs-libraries/src/**.ts'",
    { cwd: root, encoding: 'utf8' }
  )
    .split('\n')
    .filter((f) => f && !/\.spec\.ts$|\.e2e\.|\/test\//.test(f));

describe('automation guard: only the post editor can schedule or publish', () => {
  const saved = { ...process.env };
  beforeAll(() => {
    for (const name of Object.values(FEATURE_FLAGS)) delete process.env[name];
  });
  afterAll(() => {
    process.env = { ...saved };
  });

  it('every call that can schedule or publish a post is accounted for', () => {
    const found: Record<string, number> = {};
    for (const file of serverFiles()) {
      const count = read(file).match(PUBLISH_CALL)?.length || 0;
      if (count && !file.startsWith(WORKFLOW_DIR)) {
        found[file] = count;
      }
    }
    const allowed = Object.fromEntries(ALLOWED.map((s) => [s.file, s.count]));
    // A failure here means a call site was added, removed or moved: decide
    // which kind it is and update ALLOWED, with its reason.
    expect(found).toEqual(allowed);
  });

  it('with the default env every automation flag is off', () => {
    for (const flag of Object.keys(FEATURE_FLAGS) as FeatureFlag[]) {
      expect({ flag, on: isFeatureEnabled(flag) }).toEqual({ flag, on: false });
    }
  });

  it('the public API caller is not mounted while its flag is off', () => {
    expect(read('apps/backend/src/public-api/public.api.module.ts')).toMatch(
      /const authenticatedController = whenEnabled\('publicApi', \[\s*PublicIntegrationsController,?\s*\]\)/
    );
  });

  it('the agent and MCP tools are unreachable while both flags are off', () => {
    // MCP: never started
    expect(read('apps/backend/src/main.ts')).toMatch(
      /if \(isMcpEnabled\(\)\) \{\s*await startMcp\(app\);\s*\}/
    );
    // the in-app agent: its only route 404s first
    expect(read('apps/backend/src/api/routes/copilot.controller.ts')).toMatch(
      /async agent\([\s\S]*?\) \{\s*requireAiAgent\(\);/
    );
    // and nothing else runs the Mastra agent that carries the tools
    const agentRunners = serverFiles().filter((f) =>
      /getLocalAgents\(|mastra\.getAgent\('postaryx'\)\.(generate|stream)/.test(read(f))
    );
    expect(agentRunners).toEqual(['apps/backend/src/api/routes/copilot.controller.ts']);
  });

  it('the drafts-only callers really save drafts', () => {
    const autopost = read('libraries/nestjs-libraries/src/database/prisma/autopost/autopost.service.ts');
    expect(autopost.slice(autopost.indexOf('this._postsService.createPost(')).slice(0, 300)).toMatch(/type: 'draft'/);
    const clipping = read('libraries/nestjs-libraries/src/database/prisma/clipping/clipping.service.ts');
    expect(clipping.slice(clipping.indexOf('this._postsService.createPost(')).slice(0, 300)).toMatch(/type: 'draft'/);
    const service = read('libraries/nestjs-libraries/src/database/prisma/posts/posts.service.ts');
    const generator = service.slice(service.indexOf('async generatePostsDraft('));
    expect(generator.slice(0, generator.indexOf('\n  }\n'))).toMatch(/type: 'draft'/);
  });

  it('every post workflow guards its repeat occurrence with the flag', () => {
    const files = serverFiles().filter((f) => f.startsWith(WORKFLOW_DIR) && /post\.workflow\.v[\d.]+\.ts$/.test(f));
    expect(files.length).toBeGreaterThanOrEqual(12);
    for (const file of files) {
      const code = read(file);
      const starts = code.match(PUBLISH_CALL) || [];
      expect({ file, starts: starts.length }).toEqual({ file, starts: 1 });
      expect({
        file,
        guarded: /todo\.type === 'repeat-post' &&\s*\(!patched\(REPEAT_POST_FLAG\) \|\| \(await isRepeatPostEnabled\(\)\)\)\s*\) \{\s*await startChild\(/.test(code),
      }).toEqual({ file, guarded: true });
    }
  });

  describe('webhook platform exclusion (POSTARYX_WEBHOOKS_EXCLUDE)', () => {
    it('sendWebhooks checks the flag first and the exclusion before sending anything', () => {
      const code = read('apps/orchestrator/src/activities/post.activity.ts');
      const start = code.indexOf('async sendWebhooks(');
      const body = code.slice(start, code.indexOf('\n  @ActivityMethod()', start));
      const flag = body.indexOf('if (!isWebhooksEnabled())');
      const excluded = body.search(/providers\.some\(\(provider\) => !provider \|\| isWebhookExcludedPlatform\(provider\)\)/);
      const send = body.indexOf('fetch(webhook.url');
      expect({ flag: flag > -1, excluded: excluded > -1, send: send > -1 }).toEqual({ flag: true, excluded: true, send: true });
      expect(flag).toBeLessThan(excluded);
      expect(excluded).toBeLessThan(send);
    });

    it('sendWebhooks is the only place a webhook is sent', () => {
      const senders = serverFiles().filter((f) => /fetch\(\s*webhook\.url/.test(read(f)));
      expect(senders).toEqual(['apps/orchestrator/src/activities/post.activity.ts']);
    });

    it('the example env excludes youtube (it is not hard-coded anywhere)', () => {
      const line = read('.env.example').match(/^POSTARYX_WEBHOOKS_EXCLUDE=(.*)$/m);
      const { parsePlatformList } = require('@gitroom/helpers/utils/platform.exclusions');
      expect(parsePlatformList(line?.[1]?.replace(/"/g, ''))).toContain('youtube');
    });

    it('the backend and the orchestrator both log the policy warning at startup', () => {
      for (const file of ['apps/backend/src/main.ts', 'apps/orchestrator/src/main.ts']) {
        expect({ file, warns: /logAutomationPolicyWarnings\(/.test(read(file)) }).toEqual({ file, warns: true });
      }
    });

    it('the webhook channel picker hides excluded platforms', () => {
      const picker = read('apps/frontend/src/components/webhooks/webhooks.tsx');
      expect(picker).toMatch(/features\.webhooksExclude\.includes\(/);
      expect(picker).toMatch(/integrations=\{dataList\.integrations\.filter\(notExcluded\)\}/);
    });
  });
});
