jest.mock('isomorphic-dompurify', () => ({ __esModule: true, default: { sanitize: (s: string) => s, addHook: () => undefined } }));
import { OrganizationService } from './organization.service';

describe('OrganizationService.getOrgByApiKey follows the public API and MCP flags', () => {
  const env = { ...process.env };
  const org = { id: 'org-1' };
  const repository = { getOrgByApiKey: jest.fn().mockResolvedValue(org) };
  const service = new OrganizationService(repository as any, {} as any);

  beforeEach(() => {
    delete process.env.POSTARYX_ENABLE_PUBLIC_API;
    delete process.env.POSTARYX_ENABLE_MCP;
  });
  afterEach(() => {
    process.env = { ...env };
    jest.clearAllMocks();
  });

  it('both off (unset): no key matches and the database is not asked', async () => {
    await expect(service.getOrgByApiKey('key')).resolves.toBeNull();
    expect(repository.getOrgByApiKey).not.toHaveBeenCalled();
  });

  it.each(['POSTARYX_ENABLE_PUBLIC_API', 'POSTARYX_ENABLE_MCP'])(
    '%s on: the key resolves as before',
    async (name) => {
      process.env[name] = 'true';
      await expect(service.getOrgByApiKey('key')).resolves.toBe(org);
    }
  );
});
