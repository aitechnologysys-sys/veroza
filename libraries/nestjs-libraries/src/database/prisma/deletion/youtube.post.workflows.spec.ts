import { YouTubePostWorkflows } from './youtube.post.workflows';

const info = (workflowId: string, postId?: string) => ({
  workflowId,
  runId: `${workflowId}-run`,
  typedSearchAttributes: {
    get: (key: { name: string }) => (key.name === 'postId' ? postId : undefined),
  },
});

const build = (running: any[], terminate = jest.fn(async () => undefined)) => {
  const list = jest.fn(() =>
    (async function* () {
      for (const r of running) yield r;
    })()
  );
  const getHandle = jest.fn(() => ({ terminate }));
  const temporal = {
    client: { getRawClient: () => ({ workflow: { list, getHandle } }) },
  };
  const service = new YouTubePostWorkflows(temporal as any);
  jest.spyOn((service as any)._logger, 'warn').mockImplementation(() => undefined);
  return { service, list, getHandle, terminate };
};

describe('YouTubePostWorkflows.stop', () => {
  it("terminates only the running workflows of the given posts, in the Workspace's query", async () => {
    const { service, list, getHandle, terminate } = build([
      info('post_a', 'post-a'),
      info('post_other', 'post-other'),
      info('post_b_x1', 'post-b'),
      info('streak', undefined),
    ]);

    const result = await service.stop('org-1', ['post-a', 'post-b']);

    expect(list).toHaveBeenCalledWith({
      query: 'organizationId="org-1" AND ExecutionStatus="Running"',
    });
    expect(getHandle.mock.calls).toEqual([
      ['post_a', 'post_a-run'],
      ['post_b_x1', 'post_b_x1-run'],
    ]);
    expect(terminate).toHaveBeenCalledTimes(2);
    expect(result).toEqual({ stopped: 2, failed: 0 });
  });

  it('does not query Temporal when there are no posts', async () => {
    const { service, list } = build([info('post_a', 'post-a')]);

    await expect(service.stop('org-1', [])).resolves.toEqual({ stopped: 0, failed: 0 });
    expect(list).not.toHaveBeenCalled();
  });

  it('counts a failed terminate and goes on, never throwing', async () => {
    const terminate = jest
      .fn()
      .mockRejectedValueOnce(new Error('already closed'))
      .mockResolvedValueOnce(undefined);
    const { service } = build([info('post_a', 'post-a'), info('post_b', 'post-b')], terminate);

    await expect(service.stop('org-1', ['post-a', 'post-b'])).resolves.toEqual({
      stopped: 1,
      failed: 1,
    });
  });

  it('reports, without throwing, when Temporal cannot be reached', async () => {
    const service = new YouTubePostWorkflows({
      client: {
        getRawClient: () => ({
          workflow: {
            list: () => {
              throw new Error('ECONNREFUSED');
            },
          },
        }),
      },
    } as any);
    jest.spyOn((service as any)._logger, 'warn').mockImplementation(() => undefined);

    await expect(service.stop('org-1', ['post-a'])).resolves.toEqual({ stopped: 0, failed: 1 });
  });
});
