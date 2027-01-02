import { InfiniteWorkflowRegister } from '@gitroom/nestjs-libraries/temporal/infinite.workflow.register';

describe('InfiniteWorkflowRegister', () => {
  const ORIGINAL = process.env.RUN_CRON;
  afterEach(() => {
    if (ORIGINAL === undefined) delete process.env.RUN_CRON;
    else process.env.RUN_CRON = ORIGINAL;
  });

  const withStart = (start: jest.Mock) =>
    new InfiniteWorkflowRegister({
      client: { getRawClient: () => ({ workflow: { start } }) },
    } as any);

  it('starts the YouTube purge and the influencer check on every deployment, even without RUN_CRON', async () => {
    delete process.env.RUN_CRON;
    const start = jest.fn(async () => undefined);

    await withStart(start).onModuleInit();

    expect(start).toHaveBeenCalledTimes(2);
    expect(start).toHaveBeenCalledWith('youtubeDataPurgeWorkflow', {
      workflowId: 'youtube-data-purge-workflow',
      taskQueue: 'main',
    });
    expect(start).toHaveBeenCalledWith('influencerRewardWorkflow', {
      workflowId: 'influencer-reward-workflow',
      taskQueue: 'main',
    });
  });

  it('treats "already started" as the normal case and starts the rest', async () => {
    process.env.RUN_CRON = 'true';
    const start = jest.fn(async (name: string) => {
      if (name === 'youtubeDataPurgeWorkflow') {
        throw new Error('Workflow execution already started');
      }
    });

    await expect(withStart(start).onModuleInit()).resolves.toBeUndefined();

    expect(start.mock.calls.map((c: any[]) => c[0])).toEqual([
      'youtubeDataPurgeWorkflow',
      'influencerRewardWorkflow',
      'missingPostWorkflow',
      'metaDeletionReconcileWorkflow',
    ]);
  });

  it('does not throw when Temporal is not connected', async () => {
    await expect(
      new InfiniteWorkflowRegister({ client: undefined } as any).onModuleInit()
    ).resolves.toBeUndefined();
  });
});
