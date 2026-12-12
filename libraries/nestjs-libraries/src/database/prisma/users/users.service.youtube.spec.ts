// The real repository modules pull in the storage layer, whose `file-type`
// dependency is ESM-only and cannot load under the unit Jest config.
jest.mock(
  '@gitroom/nestjs-libraries/database/prisma/integrations/integration.repository',
  () => ({ IntegrationRepository: class IntegrationRepository {} })
);
jest.mock(
  '@gitroom/nestjs-libraries/database/prisma/deletion/youtube.data.deletion.service',
  () => ({ YouTubeDataDeletionService: class YouTubeDataDeletionService {} })
);

import { Role } from '@prisma/client';
import { UsersService } from '@gitroom/nestjs-libraries/database/prisma/users/users.service';

const build = (youtube: any) => {
  const order: string[] = [];
  const org = {
    id: 'org-1',
    users: [{ role: Role.SUPERADMIN }],
    subscription: null,
  };
  const organizationRepository = {
    getOrgsByUserId: jest.fn(async () => [org]),
    getTeam: jest.fn(async () => ({ users: [] })),
    deleteTeamMember: jest.fn(async () => undefined),
    deleteOrganization: jest.fn(async () => {
      order.push('deleteOrganization');
    }),
  };
  const integrationRepository = {
    deleteIntegrationsForAccount: jest.fn(async () => {
      order.push('deleteIntegrationsForAccount');
    }),
  };
  const usersRepository = {
    deleteAccount: jest.fn(async () => {
      order.push('deleteAccount');
    }),
  };
  const service = new UsersService(
    usersRepository as any,
    organizationRepository as any,
    integrationRepository as any,
    {} as any,
    youtube
  );
  return { service, order };
};

describe('UsersService.deleteAccount — YouTube data', () => {
  it('deletes YouTube data and chat history before the integrations are hashed', async () => {
    const order: string[] = [];
    const youtube = {
      deleteYouTubeDataForOrganization: jest.fn(async () => {
        order.push('youtube');
        return { total: 1, deleted: 1 };
      }),
      deleteChatHistoryForOrganization: jest.fn(async () => {
        order.push('chat');
      }),
    };
    const built = build(youtube);

    await built.service.deleteAccount('user-1');

    expect(youtube.deleteYouTubeDataForOrganization).toHaveBeenCalledWith(
      'org-1',
      'account_deletion'
    );
    expect([...order, ...built.order]).toEqual([
      'youtube',
      'chat',
      'deleteIntegrationsForAccount',
      'deleteOrganization',
      'deleteAccount',
    ]);
  });

  it('still deletes the account when the YouTube deletion fails', async () => {
    const youtube = {
      deleteYouTubeDataForOrganization: jest.fn(async () => {
        throw new Error('google down');
      }),
      deleteChatHistoryForOrganization: jest.fn(async () => undefined),
    };
    const built = build(youtube);

    await built.service.deleteAccount('user-1');

    expect(built.order).toEqual([
      'deleteIntegrationsForAccount',
      'deleteOrganization',
      'deleteAccount',
    ]);
  });
});
