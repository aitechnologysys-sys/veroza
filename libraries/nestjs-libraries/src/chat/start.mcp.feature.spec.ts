import 'reflect-metadata';
// startMcp's imports pull in Mastra, which ships ESM Jest can't load; the gate
// runs before any of them is used.
jest.mock('@mastra/mcp', () => ({ MCPServer: class {} }));
jest.mock('@gitroom/nestjs-libraries/chat/mastra.service', () => ({ MastraService: class {} }));
jest.mock('@gitroom/nestjs-libraries/chat/load.tools.service', () => ({ LoadToolsService: class {} }));
jest.mock('@gitroom/nestjs-libraries/chat/mcp.relay.service', () => ({ McpRelayService: class {} }));
jest.mock('isomorphic-dompurify', () => ({
  __esModule: true,
  default: { sanitize: (html: string) => html, addHook: () => undefined },
}));
import { startMcp } from '@gitroom/nestjs-libraries/chat/start.mcp';

describe('MCP server', () => {
  const saved = process.env.PUBLIC_API_ENABLED;
  afterEach(() => {
    if (saved === undefined) delete process.env.PUBLIC_API_ENABLED;
    else process.env.PUBLIC_API_ENABLED = saved;
  });

  it('MCP does not start while the public API is off', async () => {
    delete process.env.PUBLIC_API_ENABLED;
    const app = { get: jest.fn(), use: jest.fn() };

    await startMcp(app as any);

    expect(app.get).not.toHaveBeenCalled();
    expect(app.use).not.toHaveBeenCalled();
  });

  it('MCP starts setting up while the public API is on', async () => {
    process.env.PUBLIC_API_ENABLED = 'true';
    const stop = new Error('stop after the gate');
    const app = {
      get: jest.fn(() => {
        throw stop;
      }),
      use: jest.fn(),
    };

    await expect(startMcp(app as any)).rejects.toBe(stop);
    expect(app.get).toHaveBeenCalled();
  });
});
