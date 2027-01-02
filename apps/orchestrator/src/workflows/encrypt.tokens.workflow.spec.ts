const encryptStoredTokens = jest.fn();
const continueAsNew = jest.fn(async (_args: unknown) => 'continued');
jest.mock('@temporalio/workflow', () => ({
  proxyActivities: () => ({ encryptStoredTokens: (after?: string) => encryptStoredTokens(after) }),
  continueAsNew: (args: unknown) => continueAsNew(args),
}));

import { encryptTokensWorkflow } from '@gitroom/orchestrator/workflows/encrypt.tokens.workflow';

beforeEach(() => jest.clearAllMocks());

describe('encryptTokensWorkflow', () => {
  it('goes through every page and adds up the results', async () => {
    encryptStoredTokens
      .mockResolvedValueOnce({ changed: 2, failed: 1, lastId: 'b' })
      .mockResolvedValueOnce({ changed: 1, failed: 0, lastId: undefined });

    await expect(encryptTokensWorkflow()).resolves.toEqual({ changed: 3, failed: 1 });
    expect(encryptStoredTokens.mock.calls).toEqual([[undefined], ['b']]);
  });

  it('starts a new run after 100 pages, where it left off', async () => {
    encryptStoredTokens.mockResolvedValue({ changed: 1, failed: 0, lastId: 'z' });

    await encryptTokensWorkflow({ lastId: 'a', changed: 5 });

    expect(continueAsNew).toHaveBeenCalledWith({ lastId: 'z', changed: 105, failed: 0 });
  });
});
