// The Agent page can schedule and publish; a bookmark to it must not get round
// the switched-off menu entry.
const mockRedirect = jest.fn((_path: string) => {
  throw new Error('NEXT_REDIRECT');
});
jest.mock('next/navigation', () => ({ redirect: (path: string) => mockRedirect(path) }));
jest.mock('@gitroom/frontend/components/agents/agent', () => ({ Agent: () => null }));

import Layout from './layout';

describe('agents layout', () => {
  const saved = process.env.AI_AGENT_ENABLED;
  afterEach(() => {
    mockRedirect.mockClear();
    if (saved === undefined) delete process.env.AI_AGENT_ENABLED;
    else process.env.AI_AGENT_ENABLED = saved;
  });

  it('agents redirect to the calendar while the agent is off', async () => {
    delete process.env.AI_AGENT_ENABLED;

    await expect(Layout({ children: null })).rejects.toThrow('NEXT_REDIRECT');
    expect(mockRedirect).toHaveBeenCalledWith('/launches');
  });

  it('agents page renders while the agent is on', async () => {
    process.env.AI_AGENT_ENABLED = 'true';

    expect(await Layout({ children: null })).toBeTruthy();
    expect(mockRedirect).not.toHaveBeenCalled();
  });
});
