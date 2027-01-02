/**
 * Drives influencerRewardWorkflow with `@temporalio/workflow` replaced by plain
 * functions, like youtube.purge.workflow.spec.ts.
 */
const mockOrder: string[] = [];
const mockRun = jest.fn(async () => undefined);

jest.mock('@temporalio/workflow', () => {
  const known: Record<string, unknown> = {
    ...jest.requireActual('@temporalio/common'),
    proxyActivities: () =>
      new Proxy(
        {},
        {
          get: (_t, name: string) =>
            name === 'runInfluencerDailyCheck'
              ? () => {
                  mockOrder.push('check');
                  return mockRun();
                }
              : jest.fn(),
        }
      ),
    sleep: async (duration: string) => mockOrder.push(`sleep ${duration}`),
    continueAsNew: async () => mockOrder.push('continueAsNew'),
  };
  // index.ts loads every workflow; the rest of the API only needs to exist.
  return new Proxy(known, {
    get: (t: any, name: string) => (name in t ? t[name] : (t[name] = jest.fn())),
  });
});

import { readFileSync } from 'fs';
import { join } from 'path';
import * as workflows from './index';
import { InfluencerActivity } from '../activities/influencer.activity';

describe('influencerRewardWorkflow', () => {
  beforeEach(() => mockOrder.splice(0));

  it('is exported to the worker, checks once, sleeps a day and starts over', async () => {
    await workflows.influencerRewardWorkflow();
    expect(mockOrder).toEqual(['check', 'sleep 24 hours', 'continueAsNew']);
  });

  it('keeps going when a check fails all its retries', async () => {
    mockRun.mockRejectedValueOnce(new Error('activity failed'));
    await expect(workflows.influencerRewardWorkflow()).resolves.toBeUndefined();
    expect(mockOrder).toEqual(['check', 'sleep 24 hours', 'continueAsNew']);
  });
});

it('runs the daily check of the reward service', async () => {
  const runDailyCheck = jest.fn().mockResolvedValue({ counted: 1 });
  await expect(new InfluencerActivity({ runDailyCheck } as any).runInfluencerDailyCheck()).resolves.toEqual({ counted: 1 });
});

// Read as text: importing the module loads the whole app.
it('has its activity registered in the orchestrator', () => {
  const module = readFileSync(join(__dirname, '../app.module.ts'), 'utf8');
  expect(module.match(/\bInfluencerActivity,/g)).toHaveLength(1);
});
