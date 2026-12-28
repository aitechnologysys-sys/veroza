// Pulls in jsdom, an ESM package Jest can't load.
jest.mock('isomorphic-dompurify', () => ({
  __esModule: true,
  default: { sanitize: (html: string) => html, addHook: () => undefined },
}));
import { PostApprovalStatus } from '@prisma/client';
import { contentFingerprint } from '@gitroom/nestjs-libraries/database/prisma/posts/post.approval.rules';
import { PostApprovalService } from '@gitroom/nestjs-libraries/database/prisma/posts/post.approval.service';

const FUTURE = new Date('2100-01-08T17:00:00Z');
const PAST = new Date('2020-01-08T17:00:00Z');
const value = [{ id: 'post1', content: 'Hello', image: [] as any[] }];
const current = { id: 'post1', state: 'DRAFT' as const, publishDate: FUTURE };

const written = (id = 'post1') => async () => [{ id }];

const setup = (
  status?: PostApprovalStatus,
  { tier, fingerprint }: { tier?: string; fingerprint?: string } = {}
) => {
  const approval = status && {
    id: 'approval1',
    postId: 'post1',
    status,
    version: 1,
    token: 'secret',
    fingerprint: fingerprint || contentFingerprint(value, {}),
    post: { integrationId: 'channel1' },
  };
  const repository: Record<string, jest.Mock> = {
    getByPost: jest.fn(async () => approval || null),
    getByGroup: jest.fn(async () => approval || null),
    getHistory: jest.fn(async () => [
      { type: 'ASKED', version: 1, userId: null, name: null },
      { type: 'APPROVED', version: 1, userId: 'user1', name: 'Dana' },
    ]),
    ask: jest.fn(),
    startSaving: jest.fn(async () => ({ ...approval, version: 2 })),
    askAgain: jest.fn(),
    moveToPost: jest.fn(),
    setStatus: jest.fn(async (..._args: any[]) => true),
    addEvent: jest.fn(),
    decide: jest.fn(async (..._args: any[]): Promise<any> => ({ id: 'post1', late: false })),
    transaction: jest.fn((run: any): Promise<any> => run(repository, 'tx')),
  };
  const service = new PostApprovalService(
    repository as any,
    { getSubscription: async () => (tier ? { subscriptionTier: tier } : null) } as any
  );
  const save = (
    type: 'draft' | 'schedule' | 'update',
    options: { needsApproval?: boolean; value?: any[]; date?: Date; publishable?: boolean; group?: string; current?: any; channel?: string } = {}
  ) =>
    service.prepareSave(
      'org1',
      {
        value: options.value || value,
        settings: {},
        group: options.group,
        integration: { id: options.channel || 'channel1' },
      },
      { type, needsApproval: options.needsApproval, date: options.date || FUTURE },
      options.current === undefined ? current : options.current,
      async () => options.publishable ?? true
    );
  return { service, repository, save };
};

describe('PostApprovalService', () => {
  const billing = process.env.BILLING_ENABLED;
  beforeEach(() => {
    process.env.BILLING_ENABLED = 'true';
  });
  afterEach(() => {
    if (billing === undefined) delete process.env.BILLING_ENABLED;
    else process.env.BILLING_ENABLED = billing;
  });

  describe('plans', () => {
    it.each(['STANDARD', undefined])('%s cannot turn the switch on', async (tier) => {
      const { save } = setup(undefined, { tier });

      await expect(save('schedule', { needsApproval: true })).rejects.toThrow('Team plan');
    });

    it.each(['TEAM', 'PRO', 'ULTIMATE'])('%s can turn it on', async (tier) => {
      const { save } = setup(undefined, { tier });

      await expect(save('schedule', { needsApproval: true })).resolves.toMatchObject({
        ask: 'WAITING',
      });
    });

    it('is allowed when billing is off', async () => {
      process.env.BILLING_ENABLED = 'false';
      const { save } = setup();

      await expect(save('schedule', { needsApproval: true })).resolves.toMatchObject({
        ask: 'WAITING',
      });
    });

    it('a waiting post keeps working after a downgrade', async () => {
      const { save, service } = setup('WAITING', { tier: 'STANDARD' });

      await expect(
        save('schedule', { value: [{ ...value[0], content: 'Edited' }] })
      ).resolves.toMatchObject({ ask: 'WAITING' });
      await expect(
        service.decide('post1', 1, 'approve', { name: 'Maria' })
      ).resolves.toMatchObject({ id: 'post1' });
    });
  });

  it('first time: stores the question once the post exists', async () => {
    const { service, repository, save } = setup(undefined, { tier: 'TEAM' });

    const prepared = await save('schedule', { needsApproval: true, current: null });
    await service.save('org1', prepared, written());
    expect(repository.startSaving).not.toHaveBeenCalled();

    expect(repository.ask).toHaveBeenCalledWith(
      'org1',
      'post1',
      'WAITING',
      contentFingerprint(value, {}),
      JSON.stringify([{ content: 'Hello', image: [] }])
    );
  });

  it('an edit closes the old version before the content is written', async () => {
    const { service, repository, save } = setup('APPROVED');

    const prepared = await save('update', { value: [{ ...value[0], content: 'Edited' }] });
    expect(repository.startSaving).not.toHaveBeenCalled();
    const write = jest.fn(async (_tx?: any) => {
      expect(repository.startSaving).toHaveBeenCalledWith('approval1');
      expect(repository.askAgain).not.toHaveBeenCalled();
      return [{ id: 'post1' }];
    });
    await expect(service.save('org1', prepared, write)).resolves.toEqual({ posts: [{ id: 'post1' }] });

    expect(write).toHaveBeenCalledWith('tx');
    expect(repository.askAgain).toHaveBeenCalledWith(
      'approval1',
      2,
      'post1',
      'WAITING',
      expect.any(String),
      expect.any(String)
    );
  });

  it.each([{}, { current: null, group: 'group1' }])(
    'the same text on another channel has to be approved again (%j)',
    async (options) => {
      const { save } = setup('APPROVED');

      await expect(save('schedule', options)).resolves.toMatchObject({ status: 'APPROVED' });
      await expect(save('schedule', { ...options, channel: 'channel2' })).resolves.toMatchObject({
        saveAs: 'draft',
        ask: 'WAITING',
      });
    }
  );

  it('content the channel rejects never becomes waiting', async () => {
    const { save } = setup('WAITING', { fingerprint: 'old' });

    await expect(save('draft', { publishable: false })).resolves.toMatchObject({
      saveAs: 'draft',
      ask: 'NOT_ASKED',
    });
  });

  it('a post that gets a new id keeps its approval', async () => {
    const { service, repository, save } = setup('APPROVED');

    const prepared = await save('schedule', { current: null, group: 'group1' });
    await service.save('org1', prepared, written('post2'));

    expect(repository.getByGroup).toHaveBeenCalledWith('org1', 'group1');
    expect(repository.moveToPost).toHaveBeenCalledWith('approval1', 'post2');
    expect(prepared.saveAs).toBe('schedule');
  });

  it('turning the switch off is kept in the history', async () => {
    const { service, repository, save } = setup('WAITING');

    const write = jest.fn(async () => {
      expect(repository.setStatus).toHaveBeenCalled();
      return [{ id: 'post1' }];
    });
    await service.save('org1', await save('schedule', { needsApproval: false }), write);

    expect(write).toHaveBeenCalledWith('tx');
    expect(repository.setStatus).toHaveBeenCalledWith('approval1', 'OFF');
    expect(repository.addEvent).toHaveBeenCalledWith('approval1', 'OFF', 1);
  });

  it('a status only moves on from the one the save started with', async () => {
    const { service, repository, save } = setup('CHANGES');
    repository.setStatus.mockResolvedValue(false);

    // The client approved in the meantime: that stands
    await expect(
      service.save('org1', await save('schedule'), written())
    ).resolves.toMatchObject({ takenBack: false });
    expect(repository.setStatus).toHaveBeenCalledWith('approval1', 'WAITING', 'CHANGES');
  });

  it('an approval taken back during the save keeps the post off the schedule', async () => {
    const { service, repository, save } = setup('APPROVED');
    repository.setStatus.mockResolvedValue(false);

    await expect(
      service.save('org1', await save('schedule'), written())
    ).resolves.toMatchObject({ takenBack: true });
  });

  it('says when the client approved while the post was saved', async () => {
    const { service, repository, save } = setup('WAITING');
    const prepared = await save('update');
    repository.getByPost.mockResolvedValue({ status: 'APPROVED' } as any);

    await expect(service.save('org1', prepared, written())).resolves.toMatchObject({ approvedMeanwhile: true });
  });

  it.each([{}, { value: [{ ...value[0], content: 'Edited' }] }])(
    'a save that writes no post leaves the approval alone (%j)',
    async (options) => {
      const { service, repository, save } = setup('WAITING');

      await expect(
        service.save('org1', await save('schedule', options), async () => [])
      ).resolves.toEqual({ posts: [] });

      expect(repository.askAgain).not.toHaveBeenCalled();
      expect(repository.setStatus).not.toHaveBeenCalled();
    }
  );

  it('a write that fails is passed on', async () => {
    const { service, repository, save } = setup('APPROVED');
    const prepared = await save('schedule', { value: [{ ...value[0], content: 'Edited' }] });

    await expect(
      service.save('org1', prepared, async () => {
        throw new Error('database went away');
      })
    ).rejects.toThrow('database went away');
    expect(repository.askAgain).not.toHaveBeenCalled();
  });

  it('a post without approval writes nothing', async () => {
    const { service, repository, save } = setup();

    await service.save('org1', await save('schedule'), written());

    for (const write of ['ask', 'askAgain', 'moveToPost', 'setStatus', 'addEvent'] as const) {
      expect(repository[write]).not.toHaveBeenCalled();
    }
  });

  it('a new time in the editor is noted and keeps the approval', async () => {
    const { service, repository, save } = setup('APPROVED');

    await service.save(
      'org1',
      await save('schedule', { date: new Date('2100-02-01T10:00:00Z') }),
      written()
    );

    expect(repository.addEvent).toHaveBeenCalledWith('approval1', 'MOVED', 1);
  });

  describe('scheduling without a save', () => {
    it.each(['NOT_ASKED', 'SAVING', 'WAITING', 'CHANGES'] as const)(
      'a post with status %s cannot be scheduled',
      async (status) => {
        await expect(
          setup(status).service.beforeSchedule('post1', FUTURE)
        ).rejects.toThrow('waiting for client approval');
      }
    );

    it.each(['APPROVED', 'MISSED'] as const)(
      'an %s post cannot be scheduled or moved to the past',
      async (status) => {
        const { service } = setup(status);
        await expect(service.beforeSchedule('post1', PAST)).rejects.toThrow('Pick a new time');
        await expect(service.beforeMove('post1', PAST)).rejects.toThrow('Pick a new time');
      }
    );

    it.each([undefined, 'OFF'] as const)('approval %s changes nothing', async (status) => {
      const { service } = setup(status);
      await expect(service.beforeSchedule('post1', PAST)).resolves.toBe(false);
      await expect(service.beforeMove('post1', PAST)).resolves.toBeNull();
    });

    it.each(['NOT_ASKED', 'SAVING', 'WAITING', 'CHANGES'] as const)(
      'a post with status %s always moves as a draft',
      async (status) => {
        const { service, repository } = setup(status);

        await expect(service.beforeMove('post1', FUTURE)).resolves.toBe('DRAFT');
        expect(repository.addEvent).not.toHaveBeenCalled();
      }
    );

    it('moving an approved post keeps it approved and notes the move', async () => {
      const { service, repository } = setup('APPROVED');

      await expect(service.beforeMove('post1', FUTURE)).resolves.toBeNull();
      expect(repository.setStatus).not.toHaveBeenCalled();
      expect(repository.addEvent).toHaveBeenCalledWith('approval1', 'MOVED', 1);
    });

    it('a post approved too late goes back on the schedule with a new time', async () => {
      const { service, repository } = setup('MISSED');

      await expect(service.beforeMove('post1', FUTURE)).resolves.toBe('QUEUE');
      expect(repository.setStatus).toHaveBeenCalledWith('approval1', 'APPROVED', 'MISSED');
    });
  });

  it('a late approval the client just took back is not scheduled', async () => {
    const { service, repository } = setup('MISSED');
    repository.setStatus.mockResolvedValue(false);

    await expect(service.beforeSchedule('post1', FUTURE)).rejects.toThrow('just answered again');
    expect(repository.setStatus).toHaveBeenCalledWith('approval1', 'APPROVED', 'MISSED');
  });

  it.each([
    ['NOT_ASKED', true],
    ['SAVING', true],
    ['WAITING', true],
    ['CHANGES', true],
    ['APPROVED', false],
    ['MISSED', false],
    ['OFF', false],
    [undefined, false],
  ] as [PostApprovalStatus | undefined, boolean][])('with status %s, held is %s', async (status, held) => {
    expect(await setup(status).service.isHeld('post1')).toBe(held);
  });

  it.each([
    ['WAITING', true],
    ['CHANGES', true],
    ['NOT_ASKED', false],
    ['SAVING', false],
    ['APPROVED', false],
    ['MISSED', false],
    ['OFF', false],
    [undefined, false],
  ] as [PostApprovalStatus | undefined, boolean][])('with status %s, the client still has to answer: %s', async (status, waits) => {
    expect(await setup(status).service.waitsForAnswer('post1')).toBe(waits);
  });

  it('a decision that lost the race is refused', async () => {
    const { service, repository } = setup('WAITING');
    repository.decide.mockResolvedValue(null);

    await expect(service.decide('post1', 1, 'approve', {})).rejects.toThrow('changed since');
  });

  it('a decision on a post that never needed one is refused', async () => {
    await expect(setup().service.decide('post1', 1, 'approve', {})).rejects.toThrow(
      'changed since'
    );
  });

  it.each([
    ['WAITING', 'secret', true],
    ['WAITING', 'guess', false],
    ['WAITING', '', false],
    ['WAITING', undefined, false],
    [undefined, 'secret', false],
  ] as [PostApprovalStatus | undefined, string | undefined, boolean][])(
    'approval %s opened with %s: is the link of the client %s',
    async (status, token, expected) => {
      await expect(setup(status).service.isClientLink('post1', token)).resolves.toBe(expected);
    }
  );

  it('an approval that has no token yet cannot be opened by a link', async () => {
    const { service, repository } = setup();
    repository.getByPost.mockResolvedValue({ status: 'WAITING', token: null });

    await expect(service.isClientLink('post1', 'null')).resolves.toBe(false);
  });

  it('the client sees neither the token nor who in the team approved', async () => {
    const { service, repository } = setup('APPROVED');
    repository.getHistory.mockResolvedValue([
      { id: 'e1', type: 'CHANGES', version: 1, userId: null, name: 'Maria' },
      { id: 'e2', type: 'APPROVED', version: 1, userId: 'user1', name: 'Dana Lee' },
    ]);

    const forClient = await service.getClientStatus('post1');

    expect(forClient!.history.map((event) => event.name)).toEqual(['Maria', null]);
    expect(Object.keys(forClient!).sort()).toEqual(['history', 'status', 'version']);
    await expect(service.getStatus('post1')).resolves.toMatchObject({ token: 'secret' });
    await expect(setup().service.getClientStatus('post1')).resolves.toBeNull();
  });

  it('the history tells the team from the client without giving out user ids', async () => {
    const status = await setup('APPROVED').service.getStatus('post1');

    expect(status!.history.map((event: any) => event.byTeam)).toEqual([false, true]);
    expect(JSON.stringify(status)).not.toContain('user1');
    await expect(setup().service.getStatus('post1')).resolves.toBeNull();
  });
});
