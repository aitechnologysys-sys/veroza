/**
 * The repeat-post check (repeat.post.flag.ts), driven through postWorkflowV105
 * with @temporalio/workflow replaced by plain functions, like
 * post.workflow.v1.0.5.spec.ts. `patched()` true is a workflow reaching the
 * check from now on; false is the replay of a history recorded before it.
 * The last test checks every post workflow version carries the same guard.
 */
import { readdirSync, readFileSync } from 'fs';
import { join } from 'path';

const mockActivities: Record<string, jest.Mock> = {};
const mockPatched = jest.fn((_id: string) => true);
const mockStartChild = jest.fn(async (..._args: unknown[]) => undefined);

jest.mock('@temporalio/workflow', () => {
  const common = jest.requireActual('@temporalio/common');
  return {
    ActivityFailure: common.ActivityFailure,
    ApplicationFailure: common.ApplicationFailure,
    proxyActivities: () =>
      new Proxy(
        {},
        {
          get: (_target, name: string) => (mockActivities[name] ??= jest.fn()),
        }
      ),
    sleep: async () => undefined,
    patched: (id: string) => mockPatched(id),
    defineSignal: jest.fn(() => 'poke'),
    setHandler: jest.fn(),
    startChild: (...args: unknown[]) => mockStartChild(...args),
  };
});

import { postWorkflowV105 } from './post.workflow.v1.0.5';
import { REPEAT_POST_FLAG } from './repeat.post.flag';

const act = (name: string) => (mockActivities[name] ??= jest.fn());

const run = () =>
  postWorkflowV105({
    taskQueue: 'youtube',
    postId: 'post-1',
    organizationId: 'org-1',
  });

describe('repeat-post check in the post workflows', () => {
  beforeEach(() => {
    Object.values(mockActivities).forEach((fn) => fn.mockReset());
    mockPatched.mockReset().mockReturnValue(true);
    mockStartChild.mockReset().mockResolvedValue(undefined);
    act('getPost').mockResolvedValue({ id: 'post-1', state: 'QUEUE' });
    act('getPostsList').mockResolvedValue([
      {
        id: 'post-1',
        organizationId: 'org-1',
        integration: {
          id: 'int-1',
          organizationId: 'org-1',
          providerIdentifier: 'youtube',
          name: 'My Channel',
          refreshNeeded: false,
          disabled: false,
        },
        settings: '{}',
        intervalInDays: 7,
      },
    ]);
    for (const name of ['updatePost', 'inAppNotification', 'changeState', 'sendWebhooks']) {
      act(name).mockResolvedValue(undefined);
    }
    act('internalPlugs').mockResolvedValue([]);
    act('globalPlugs').mockResolvedValue([]);
    act('postSocial').mockResolvedValue([
      { id: 'post-1', postId: 'vid', releaseURL: 'https://youtu.be/vid', status: 'success' },
    ]);
  });

  it('off: the post publishes once and no next occurrence is started', async () => {
    act('isRepeatPostEnabled').mockResolvedValue(false);
    await run();
    expect(act('postSocial')).toHaveBeenCalledTimes(1);
    expect(mockPatched).toHaveBeenCalledWith(REPEAT_POST_FLAG);
    expect(act('isRepeatPostEnabled')).toHaveBeenCalledTimes(1);
    expect(mockStartChild).not.toHaveBeenCalled();
  });

  it('on: the next occurrence is started as before', async () => {
    act('isRepeatPostEnabled').mockResolvedValue(true);
    await run();
    expect(mockStartChild).toHaveBeenCalledTimes(1);
    expect((mockStartChild.mock.calls[0][1] as any).args[0]).toMatchObject({
      postId: 'post-1',
      postNow: true,
    });
  });

  it('replaying a history recorded before the check: it runs as it ran, without asking', async () => {
    mockPatched.mockReturnValue(false);
    act('isRepeatPostEnabled').mockResolvedValue(false);
    await run();
    expect(act('isRepeatPostEnabled')).not.toHaveBeenCalled();
    expect(mockStartChild).toHaveBeenCalledTimes(1);
  });

  it('every post workflow version guards its repeat branch the same way', () => {
    const files = readdirSync(__dirname).filter((f) =>
      /^post\.workflow\.v[\d.]+\.ts$/.test(f)
    );
    expect(files.length).toBeGreaterThanOrEqual(12);
    for (const file of files) {
      const code = readFileSync(join(__dirname, file), 'utf8');
      expect({ file, branches: code.match(/todo\.type === 'repeat-post'/g)?.length }).toEqual({
        file,
        branches: 1,
      });
      expect({
        file,
        guarded:
          /todo\.type === 'repeat-post' &&\s*\(!patched\(REPEAT_POST_FLAG\) \|\| \(await isRepeatPostEnabled\(\)\)\)/.test(
            code
          ),
      }).toEqual({ file, guarded: true });
      expect({ file, startChild: code.match(/startChild\(/g)?.length }).toEqual({
        file,
        startChild: 1,
      });
    }
  });
});
