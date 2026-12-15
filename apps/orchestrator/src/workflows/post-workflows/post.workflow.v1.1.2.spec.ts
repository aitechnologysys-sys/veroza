/**
 * Drives postWorkflowV112 with its activities mocked, in the same way as
 * post.workflow.v1.0.5.spec.ts (no @temporalio/testing in this repo). Pins the
 * repeat-posts switch: with repeats off a repeat chain stops at its next
 * repeat while the post's plugs still run, and a history recorded before the
 * patch (`patched()` false) replays the old path unchanged.
 */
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
    sleep: jest.fn(async () => undefined),
    patched: (id: string) => mockPatched(id),
    defineSignal: jest.fn(() => 'poke'),
    setHandler: jest.fn(),
    startChild: (...args: unknown[]) => mockStartChild(...args),
  };
});

import { postWorkflowV112 } from './post.workflow.v1.1.2';

const act = (name: string) => (mockActivities[name] ??= jest.fn());

const run = () =>
  postWorkflowV112({
    taskQueue: 'x',
    postId: 'post-1',
    organizationId: 'org-1',
    postNow: true,
  });

describe('postWorkflowV112 repeat posts', () => {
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
          providerIdentifier: 'x',
          name: 'My account',
        },
        settings: '{}',
        intervalInDays: 7,
      },
    ]);
    act('postSocialPending').mockResolvedValue([
      { id: 'post-1', postId: 'tweet-1', releaseURL: 'https://x.com/a/1', status: 'success' },
    ]);
    for (const name of ['updatePost', 'inAppNotification', 'changeState', 'sendWebhooks', 'processInternalPlug']) {
      act(name).mockResolvedValue(undefined);
    }
    act('internalPlugs').mockResolvedValue([
      { type: 'internal-plug', delay: 60000, integration: 'int-1' },
    ]);
    act('globalPlugs').mockResolvedValue([]);
  });

  it('repeat is skipped while repeats are off', async () => {
    act('repeatPostsAllowed').mockResolvedValue(false);

    await run();

    expect(mockPatched).toHaveBeenCalledWith('repeat-posts-flag');
    expect(mockStartChild).not.toHaveBeenCalled();
    expect(act('changeState')).not.toHaveBeenCalled();
  });

  it('plugs still run while repeats are off', async () => {
    act('repeatPostsAllowed').mockResolvedValue(false);

    await run();

    expect(act('processInternalPlug')).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'internal-plug', post: 'tweet-1' })
    );
  });

  it('a plug due after the skipped repeat still runs', async () => {
    const [row] = await act('getPostsList')();
    act('getPostsList').mockResolvedValue([{ ...row, intervalInDays: 1 }]);
    act('internalPlugs').mockResolvedValue([
      { type: 'internal-plug', delay: 2 * 24 * 60 * 60 * 1000, integration: 'int-1' },
    ]);
    act('repeatPostsAllowed').mockResolvedValue(false);

    await run();

    const asked = act('repeatPostsAllowed').mock.invocationCallOrder[0];
    const plugged = act('processInternalPlug').mock.invocationCallOrder[0];
    expect(asked).toBeLessThan(plugged);
    expect(mockStartChild).not.toHaveBeenCalled();
  });

  it('repeat starts a publish-now copy while repeats are on', async () => {
    act('repeatPostsAllowed').mockResolvedValue(true);

    await run();

    expect(mockStartChild).toHaveBeenCalledTimes(1);
    expect(mockStartChild.mock.calls[0][1]).toEqual(
      expect.objectContaining({
        parentClosePolicy: 'ABANDON',
        args: [{ taskQueue: 'x', postId: 'post-1', organizationId: 'org-1', postNow: true }],
      })
    );
  });

  it('replay keeps the old path', async () => {
    mockPatched.mockReturnValue(false);

    await run();

    expect(act('repeatPostsAllowed')).not.toHaveBeenCalled();
    expect(mockStartChild).toHaveBeenCalledTimes(1);
  });

  it('a post without a repeat interval never asks', async () => {
    act('getPostsList').mockResolvedValue([
      { ...(await act('getPostsList')())[0], intervalInDays: null },
    ]);

    await run();

    expect(act('repeatPostsAllowed')).not.toHaveBeenCalled();
    expect(mockStartChild).not.toHaveBeenCalled();
  });
});
