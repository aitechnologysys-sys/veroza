// Disconnecting a channel erases everything that could still sign in to it.
import { EncryptionService } from '@gitroom/nestjs-libraries/services/encryption.service';
import { IntegrationRepository } from '@gitroom/nestjs-libraries/database/prisma/integrations/integration.repository';

const buildRepository = () => {
  const update = jest.fn(async (_query: any) => ({ id: 'int-1' }));
  const repository = new IntegrationRepository(
    { model: { integration: { update } } } as any,
    {} as any,
    {} as any,
    {} as any,
    {} as any,
    {} as any,
    new EncryptionService()
  );

  return { repository, update };
};

describe.each(['deleteChannel', 'clearIntegrationCredentials'] as const)(
  '%s',
  (method) => {
    it('erases the tokens, only for the channel of that organization', async () => {
      const { repository, update } = buildRepository();
      await repository[method]('org-1', 'int-1');

      expect(update).toHaveBeenCalledTimes(1);
      const { where, data } = update.mock.calls[0][0];
      expect(where).toEqual({ id: 'int-1', organizationId: 'org-1' });
      expect(data).toMatchObject({
        token: '',
        refreshToken: null,
        tokenExpiration: null,
      });
    });

    it('erases the typed password or key', async () => {
      const { repository, update } = buildRepository();
      await repository[method]('org-1', 'int-1');

      expect(update.mock.calls[0][0].data.customInstanceDetails).toBeNull();
    });
  }
);

it('picking a page again erases everything on the row it retires', async () => {
  const update = jest.fn(async (_query: any) => ({ id: 'live' }));
  const repository = new IntegrationRepository(
    {
      model: {
        integration: {
          update,
          findUnique: jest.fn(async () => ({ id: 'live' })),
        },
      },
    } as any,
    { model: { post: { updateMany: jest.fn() } } } as any,
    {} as any,
    {} as any,
    {} as any,
    {} as any,
    new EncryptionService()
  );
  await repository.updateIntegration('retired', {
    organizationId: 'org-1',
    internalId: 'page-1',
  });

  const [retire, keep] = update.mock.calls.map(([query]) => query);
  expect(retire.where).toEqual({ id: 'retired' });
  expect(retire.data).toMatchObject({
    deletedAt: expect.any(Date),
    token: '',
    refreshToken: null,
    tokenExpiration: null,
    customInstanceDetails: null,
  });
  expect(keep.where).toEqual({ id: 'live' });
  expect(keep.data).not.toHaveProperty('customInstanceDetails');
});

it('only a disconnect retires the channel', async () => {
  const { repository, update } = buildRepository();
  await repository.deleteChannel('org-1', 'int-1');
  await repository.clearIntegrationCredentials('org-1', 'int-1');

  expect(update.mock.calls[0][0].data.deletedAt).toBeInstanceOf(Date);
  expect(update.mock.calls[1][0].data).not.toHaveProperty('deletedAt');
});
