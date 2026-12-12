import { YouTubeDataRepository } from './youtube.data.repository';

// A stand-in Prisma: each query returns a description of itself, and the
// transaction records what it was given, so the notice filter can be read.
const build = (remaining: { name: string | null }[]) => {
  const op = (name: string) => jest.fn((args: any) => ({ op: name, args }));
  const integration = {
    findMany: jest.fn(async () => remaining),
    update: op('integration.update'),
    updateMany: op('integration.updateMany'),
  };
  const prisma = {
    notifications: { deleteMany: op('notifications.deleteMany') },
    exisingPlugData: { deleteMany: op('exisingPlugData.deleteMany') },
    plugs: { deleteMany: op('plugs.deleteMany') },
    integrationsWebhooks: { deleteMany: op('integrationsWebhooks.deleteMany') },
  };
  const transaction = { model: { $transaction: jest.fn(async (ops: any[]) => ops) } };
  const repository = new YouTubeDataRepository(
    { model: { integration } } as any,
    { model: { post: { updateMany: op('post.updateMany') } } } as any,
    { model: { errors: { deleteMany: op('errors.deleteMany') } } } as any,
    transaction as any,
    prisma as any
  );
  const noticeFilters = () =>
    (transaction.model.$transaction.mock.calls[0][0] as any[])
      .filter((o) => o.op === 'notifications.deleteMany')
      .map((o) => o.args.where);
  return { repository, integration, noticeFilters };
};

const YOUTUBE_MENTION = {
  OR: [
    { content: { contains: 'youtube', mode: 'insensitive' } },
    { link: { contains: 'youtube', mode: 'insensitive' } },
    { content: { contains: 'youtu.be', mode: 'insensitive' } },
    { link: { contains: 'youtu.be', mode: 'insensitive' } },
  ],
};

describe('YouTubeDataRepository.purgeIntegration — notices', () => {
  it("deletes every YouTube notice of the Workspace that does not name a remaining YouTube channel", async () => {
    const { repository, integration, noticeFilters } = build([
      { name: 'Travel Vlog' },
      { name: ' Travel Vlog ' },
      { name: 'Cooking' },
      { name: '' },
    ]);

    await repository.purgeIntegration('int-1', [], { organizationId: 'org-1', videoRefs: [] });

    expect(integration.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          id: { not: 'int-1' },
          organizationId: 'org-1',
          providerIdentifier: 'youtube',
          deletedAt: null,
        }),
      })
    );
    expect(noticeFilters()).toEqual([
      {
        organizationId: 'org-1',
        AND: [
          YOUTUBE_MENTION,
          {
            NOT: {
              OR: [
                { content: { contains: 'Travel Vlog', mode: 'insensitive' } },
                { content: { contains: 'Cooking', mode: 'insensitive' } },
              ],
            },
          },
        ],
      },
    ]);
  });

  it('deletes every YouTube notice when no YouTube channel is left', async () => {
    const { repository, noticeFilters } = build([]);

    await repository.purgeIntegration('int-1', [], { organizationId: 'org-1', videoRefs: [] });

    expect(noticeFilters()).toEqual([{ organizationId: 'org-1', AND: [YOUTUBE_MENTION] }]);
  });

  it('touches no notice when the Workspace is not known', async () => {
    const { repository, integration, noticeFilters } = build([{ name: 'Travel Vlog' }]);

    await repository.purgeIntegration('int-1', []);

    expect(integration.findMany).not.toHaveBeenCalled();
    expect(noticeFilters()).toEqual([]);
  });
});
