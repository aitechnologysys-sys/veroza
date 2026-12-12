/**
 * Drives youtubeDataPurgeWorkflow with `@temporalio/workflow` replaced by
 * plain functions (@temporalio/testing is not installed in this repo).
 * Pins the loop the deletion promises depend on: one pass, a 24-hour sleep,
 * continue-as-new, and a pass that fails all its retries never stops it.
 */
const mockRun = jest.fn(async () => ({ purged: 0 }));
const mockSleep = jest.fn(async (_d: unknown) => undefined);
const mockContinueAsNew = jest.fn(async () => undefined);
let proxyOptions: any;

jest.mock('@temporalio/workflow', () => {
  const common = jest.requireActual('@temporalio/common');
  const known: Record<string, unknown> = {
    ...common,
    proxyActivities: (options: any) => {
      // Other workflows in index.ts proxy their own activities at load time.
      if (options?.startToCloseTimeout === '2 hours') proxyOptions = options;
      return new Proxy(
        { runYouTubeDailyPurge: () => mockRun() },
        { get: (t: any, name: string) => t[name] ?? jest.fn() }
      );
    },
    sleep: (d: unknown) => mockSleep(d),
    continueAsNew: () => mockContinueAsNew(),
  };
  // index.ts loads every workflow; the rest of the API only needs to exist.
  return new Proxy(known, {
    get: (t: any, name: string) => (name in t ? t[name] : (t[name] = jest.fn())),
  });
});

import { youtubeDataPurgeWorkflow } from './youtube.purge.workflow';
import * as workflows from './index';

describe('youtubeDataPurgeWorkflow', () => {
  beforeEach(() => jest.clearAllMocks());

  it('runs one pass, sleeps a day, then continues as new', async () => {
    const order: string[] = [];
    mockRun.mockImplementationOnce(async () => {
      order.push('pass');
      return { purged: 1 };
    });
    mockSleep.mockImplementationOnce(async () => {
      order.push('sleep');
    });
    mockContinueAsNew.mockImplementationOnce(async () => {
      order.push('continueAsNew');
    });

    await youtubeDataPurgeWorkflow();

    expect(order).toEqual(['pass', 'sleep', 'continueAsNew']);
    expect(mockSleep).toHaveBeenCalledWith('24 hours');
  });

  it('keeps going when the pass fails all its retries', async () => {
    mockRun.mockRejectedValueOnce(new Error('activity failed'));

    await expect(youtubeDataPurgeWorkflow()).resolves.toBeUndefined();

    expect(mockSleep).toHaveBeenCalledWith('24 hours');
    expect(mockContinueAsNew).toHaveBeenCalledTimes(1);
  });

  it('gives a pass 2 hours on the main queue, with 3 attempts', () => {
    expect(proxyOptions).toMatchObject({
      startToCloseTimeout: '2 hours',
      taskQueue: 'main',
      retry: { maximumAttempts: 3 },
    });
  });

  it('is exported to the worker under the name the register starts', () => {
    expect(typeof (workflows as any).youtubeDataPurgeWorkflow).toBe('function');
  });
});
