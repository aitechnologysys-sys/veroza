// Pulls in jsdom, an ESM package Jest can't load.
jest.mock('isomorphic-dompurify', () => ({
  __esModule: true,
  default: { sanitize: (html: string) => html, addHook: () => undefined },
}));
jest.mock('@gitroom/nestjs-libraries/agent/agent.graph.service', () => ({ AgentGraphService: class {} }));
import { PostsController } from '@gitroom/backend/api/routes/posts.controller';

describe('PostsController, client approval', () => {
  const org = { id: 'org1' } as any;
  const user = { id: 'user1', name: 'Dana' } as any;
  const service = {
    getApproval: jest.fn(async () => ({ status: 'WAITING' })),
    approveAsTeam: jest.fn(async () => ({ late: false })),
  };
  const controller = new PostsController(service as any, {} as any, {} as any);

  it('reads the approval inside the organization of the user', async () => {
    await expect(controller.getApproval(org, 'post1')).resolves.toEqual({ approval: { status: 'WAITING' } });
    expect(service.getApproval).toHaveBeenCalledWith('post1', 'org1');
  });

  it('a teammate approves the version they looked at, inside their organization', async () => {
    await expect(controller.approveForClient(org, user, 'post1', { version: 2 })).resolves.toEqual({ late: false });
    expect(service.approveAsTeam).toHaveBeenCalledWith('org1', user, 'post1', 2);
  });
});
