import 'reflect-metadata';
import { NotFoundException } from '@nestjs/common';
import { GUARDS_METADATA } from '@nestjs/common/constants';
// The controller's imports pull in Mastra, which ships ESM Jest can't load;
// only the route metadata matters here.
jest.mock('@ag-ui/mastra', () => ({ MastraAgent: class {} }));
jest.mock('@gitroom/nestjs-libraries/chat/mastra.service', () => ({ MastraService: class {} }));
jest.mock('@mastra/core/di', () => ({ RequestContext: class {} }));
import { CopilotController } from '@gitroom/backend/api/routes/copilot.controller';

const guardOf = (handler: keyof CopilotController) => {
  const guards = Reflect.getMetadata(GUARDS_METADATA, CopilotController.prototype[handler]) || [];
  return guards.length ? new guards[0]() : undefined;
};

describe('AI agent routes', () => {
  const saved = process.env.AI_AGENT_ENABLED;
  afterEach(() => {
    if (saved === undefined) delete process.env.AI_AGENT_ENABLED;
    else process.env.AI_AGENT_ENABLED = saved;
  });

  it.each(['agent', 'getMessagesList', 'getList'] as const)(
    'agent routes 404 while the agent is off (%s)',
    (handler) => {
      const guard = guardOf(handler);

      delete process.env.AI_AGENT_ENABLED;
      expect(() => guard.canActivate()).toThrow(NotFoundException);
      process.env.AI_AGENT_ENABLED = 'true';
      expect(guard.canActivate()).toBe(true);
    }
  );

  it.each(['chatAgent', 'calculateCredits'] as const)(
    'editor AI routes stay (%s)',
    (handler) => {
      expect(guardOf(handler)).toBeUndefined();
    }
  );
});
