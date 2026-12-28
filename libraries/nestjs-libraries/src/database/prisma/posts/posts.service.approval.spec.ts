import 'reflect-metadata';
// Pulled in through the service's imports; its jsdom ships ESM Jest can't load.
jest.mock('isomorphic-dompurify', () => ({
  __esModule: true,
  default: { sanitize: (html: string) => html, addHook: () => undefined },
}));
import { State } from '@prisma/client';
import { PostsService } from '@gitroom/nestjs-libraries/database/prisma/posts/posts.service';

const FUTURE = '2100-01-08T17:00:00';

const setup = (state: State = 'DRAFT') => {
  const post = {
    id: 'post1',
    state,
    organizationId: 'org1',
    publishDate: new Date(FUTURE + 'Z'),
    integration: { providerIdentifier: 'bluesky', name: 'Bakery' },
  };
  const repository: Record<string, jest.Mock> = {
    getPost: jest.fn(async (id: string): Promise<any> =>
      id === 'part2' ? { id, parentPostId: 'post1' } : { id, parentPostId: null }
    ),
    getPostById: jest.fn(async (): Promise<any> => post),
    createOrUpdatePost: jest.fn(async (type: string, ..._args: any[]) => ({
      posts: [{ id: 'post1', content: '', state: type === 'draft' ? 'DRAFT' : 'QUEUE' }],
    })),
    getAnchoredCommentsForPosts: jest.fn(async (): Promise<any[]> => []),
    inTransaction: jest.fn((_tx: any): any => repository),
    changeState: jest.fn(),
    changeDate: jest.fn(async (..._args: any[]): Promise<any> => ({ state })),
  };
  const approvals = {
    prepareSave: jest.fn(async (..._args: any[]): Promise<any> => ({ saveAs: 'draft', ask: 'WAITING' })),
    save: jest.fn(async (_orgId: string, save: any, write: any): Promise<any> => ({
      posts: await write(save.ask ? 'tx' : undefined),
    })),
    beforeSchedule: jest.fn(async () => false),
    isHeld: jest.fn(async () => false),
    beforeMove: jest.fn(async (): Promise<'DRAFT' | 'QUEUE' | null> => null),
    decide: jest.fn(async (..._args: any[]) => ({ id: 'post1', organizationId: 'org1', late: false })),
    getStatus: jest.fn(async (id: string) => ({ id, token: 'secret' })),
    getClientStatus: jest.fn(async (id: string) => ({ id })),
    waitsForAnswer: jest.fn(async (id: string) => id === 'post1'),
    isClientLink: jest.fn(async (_id: string, token?: string) => token === 'secret'),
  };
  const start = jest.fn(async (..._args: any[]): Promise<any> => undefined);
  const terminate = jest.fn(async () => undefined);
  const getHandle = jest.fn((_id: string, _runId?: string) => ({ terminate }));
  const notify = jest.fn(async (..._args: any[]) => undefined);
  const service = new PostsService(
    repository as any,
    { getSocialIntegration: () => undefined } as any,
    { getIntegrationById: async () => null } as any,
    {} as any,
    {} as any,
    {} as any,
    { client: { getRawClient: () => ({ workflow: { list: () => [], start, getHandle } }) } } as any,
    {} as any,
    approvals as any,
    { inAppNotification: notify } as any
  );
  jest.spyOn(service, 'detachStaleAnchors').mockResolvedValue(undefined as any);
  const save = async (type: string, extra: Record<string, any> = {}) => {
    const result = await service.createPost(
      'org1',
      {
        type,
        date: FUTURE,
        shortLink: false,
        tags: [],
        posts: [
          {
            integration: { id: 'channel1' },
            settings: { __type: 'bluesky' },
            value: [{ id: 'post1', content: 'Hello', image: [] }],
          },
        ],
        ...extra,
      } as any,
      'WEB'
    );
    // Publish runs start in the background
    await new Promise(setImmediate);
    return result;
  };
  return { service, repository, approvals, start, getHandle, terminate, notify, save };
};

describe('PostsService with client approval', () => {
  describe('publish runs follow what is stored', () => {
    const run = (service: PostsService, state: State) =>
      service.startWorkflow('bluesky', 'post1', 'org1', state);

    it('a post that is a draft by then gets no run', async () => {
      const { service, repository, start } = setup();
      repository.getPost.mockResolvedValue({ state: 'DRAFT' });

      await run(service, 'QUEUE');

      expect(start).not.toHaveBeenCalled();
    });

    it('a post that was approved by then gets one, whoever calls last', async () => {
      const { service, repository, start } = setup();
      repository.getPost.mockResolvedValue({ state: 'QUEUE' });

      await run(service, 'DRAFT');

      expect(start).toHaveBeenCalledTimes(1);
    });

    it('a run that started while the post went back to draft is stopped, and only that one', async () => {
      const { service, repository, start, getHandle, terminate } = setup();
      repository.getPost
        .mockResolvedValueOnce({ state: 'QUEUE' })
        .mockResolvedValueOnce({ state: 'DRAFT' });
      start.mockResolvedValue({ firstExecutionRunId: 'run1' });

      await run(service, 'QUEUE');

      expect(getHandle).toHaveBeenLastCalledWith('post_post1', 'run1');
      expect(terminate).toHaveBeenCalledTimes(2);
    });

    it.each([
      ['DRAFT', 'Already posted', 0],
      ['PUBLISHED', 'Already posted', 1],
      ['DRAFT', 'Refresh channel needed', 1],
    ])('a run that finds a %s post and reports "%s" writes %i errors', async (state, error, writes) => {
      const { service, repository } = setup();
      repository.getPost.mockResolvedValue({ state });

      await service.changeState('post1', 'ERROR', error);

      expect(repository.changeState).toHaveBeenCalledTimes(writes);
    });

    it('still starts when the state cannot be read', async () => {
      const { service, repository, start } = setup();
      repository.getPost.mockRejectedValue(new Error('database went away'));

      await run(service, 'QUEUE');

      expect(start).toHaveBeenCalledTimes(1);
    });
  });

  it('a client whose answer is saved is not told otherwise when the team cannot be notified', async () => {
    const { service, notify } = setup();
    jest.spyOn(service as any, 'verifyRecaptcha').mockResolvedValue(undefined);
    const log = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    notify.mockRejectedValue(new Error('database went away'));

    await expect(
      service.decideAsClient('post1', { decision: 'approve', version: 1, name: 'Maria', token: 'secret' }, 'ip')
    ).resolves.toEqual({ late: false });

    expect(log).toHaveBeenCalled();
    log.mockRestore();
  });

  describe('saving', () => {
    it('a held post is saved as a draft and starts no publish run', async () => {
      const { save, repository, approvals, start, terminate } = setup();

      const [result] = await save('schedule', { needsApproval: true });

      expect(approvals.prepareSave.mock.calls[0][2]).toMatchObject({
        type: 'schedule',
        needsApproval: true,
      });
      expect(repository.createOrUpdatePost.mock.calls[0][0]).toBe('draft');
      expect(terminate).toHaveBeenCalled();
      expect(start).not.toHaveBeenCalled();
      expect(result).toMatchObject({ postId: 'post1', waitingForClient: true, approvalToken: 'secret' });
    });

    it('content the client has to look at is written in the transaction of its approval', async () => {
      const { save, repository, approvals } = setup();

      await save('schedule');
      expect(repository.inTransaction).toHaveBeenCalledWith('tx');

      repository.inTransaction.mockClear();
      approvals.prepareSave.mockResolvedValue({ saveAs: 'schedule' });
      await save('schedule');
      expect(repository.inTransaction).not.toHaveBeenCalled();
    });

    it('a post approved while it was moved in the editor gets a run for the new time', async () => {
      const { save, approvals, start } = setup();
      approvals.prepareSave.mockResolvedValue({ saveAs: 'update', status: 'WAITING' });
      await save('schedule');
      expect(start).not.toHaveBeenCalled();

      approvals.save.mockResolvedValue({
        posts: [{ id: 'post1', content: '', state: 'DRAFT' }],
        approvedMeanwhile: true,
      });
      const [result] = await save('schedule');

      expect(start).toHaveBeenCalledTimes(1);
      expect(result).not.toHaveProperty('waitingForClient');
    });

    it('a save without the switch leaves the choice to what is stored', async () => {
      const { save, approvals } = setup();

      await save('schedule');

      expect(approvals.prepareSave.mock.calls[0][2].needsApproval).toBeUndefined();
    });

    it('an approved post is scheduled as usual', async () => {
      const { save, approvals, start } = setup();
      approvals.prepareSave.mockResolvedValue({ saveAs: 'schedule', status: 'APPROVED' });

      const [result] = await save('schedule');

      expect(start).toHaveBeenCalledTimes(1);
      expect(result).not.toHaveProperty('waitingForClient');
    });

    it('a post whose approval was taken back during the save goes back to draft', async () => {
      const { save, approvals, repository, start } = setup();
      approvals.prepareSave.mockResolvedValue({ saveAs: 'schedule', status: 'APPROVED' });
      approvals.save.mockResolvedValue({
        posts: [{ id: 'post1', content: '', state: 'QUEUE' }],
        takenBack: true,
      });

      await save('schedule');

      expect(repository.changeState).toHaveBeenCalledWith('post1', 'DRAFT');
      expect(start).not.toHaveBeenCalled();
    });

    it('saves nothing when the approval rules refuse', async () => {
      const { save, approvals, repository } = setup();
      approvals.prepareSave.mockRejectedValue(new Error('needs client approval'));

      await expect(save('now')).rejects.toThrow('needs client approval');
      expect(repository.createOrUpdatePost).not.toHaveBeenCalled();
    });

    it.each([
      [{}, true],
      [{ valid: false }, false],
      [{ errors: 'Too many images' }, false],
      [{ tooLong: true }, false],
      [{ emptyContent: true }, false],
    ])('asks the client only for content the channel accepts (%j)', async (problem, expected) => {
      const { service, save, approvals } = setup();
      jest.spyOn(service, 'validatePosts').mockResolvedValue([
        { valid: true, errors: true, tooLong: false, emptyContent: false, ...problem },
      ] as any);
      await save('draft');

      const isPublishable = approvals.prepareSave.mock.calls[0][4];

      await expect(isPublishable()).resolves.toBe(expected);
    });
  });

  describe('scheduling without a save', () => {
    it("a held post can't be scheduled through the status route", async () => {
      const { service, approvals, repository, start } = setup();
      approvals.beforeSchedule.mockRejectedValue(new Error('waiting for client approval'));

      await expect(service.changePostStatus('org1', 'post1', 'schedule')).rejects.toThrow('waiting');

      expect(repository.changeState).not.toHaveBeenCalled();
      expect(start).not.toHaveBeenCalled();
    });

    it('going back to draft is always allowed', async () => {
      const { service, approvals, repository } = setup('QUEUE');

      await service.changePostStatus('org1', 'post1', 'draft');

      expect(approvals.beforeSchedule).not.toHaveBeenCalled();
      expect(repository.changeState).toHaveBeenCalledWith('post1', 'DRAFT');
    });

    it('a post approved too late is scheduled when it moves to a new time', async () => {
      const { service, approvals, repository, start } = setup('DRAFT');
      approvals.beforeMove.mockResolvedValue('QUEUE');

      await service.changeDate('org1', 'post1', FUTURE);

      expect(repository.changeDate.mock.calls[0][3]).toBe(false);
      expect(start).toHaveBeenCalledTimes(1);
    });

    it('a held post that failed to publish moves as a draft', async () => {
      const { service, approvals, repository, start } = setup('ERROR');
      approvals.beforeMove.mockResolvedValue('DRAFT');

      await service.changeDate('org1', 'post1', FUTURE);

      expect(repository.changeDate.mock.calls[0][3]).toBe(true);
      expect(start).not.toHaveBeenCalled();
    });

    it.each([
      ['DRAFT', 0],
      ['QUEUE', 1],
    ])('moving a waiting post never writes its state, so an approval meanwhile stays (now %s)', async (now, runs) => {
      const { service, approvals, repository, start, terminate } = setup('DRAFT');
      approvals.beforeMove.mockResolvedValue('DRAFT');
      repository.changeDate.mockResolvedValue({ state: now });

      await service.changeDate('org1', 'post1', FUTURE);

      expect(repository.changeDate.mock.calls[0][4]).toBe('update');
      expect(start).toHaveBeenCalledTimes(runs);
      if (!runs) expect(terminate).not.toHaveBeenCalled();
    });

    it('an approval taken back while the post is being moved or scheduled wins', async () => {
      const { service, repository, approvals, start } = setup('QUEUE');
      approvals.isHeld.mockResolvedValue(true);

      await service.changeDate('org1', 'post1', FUTURE);
      const { state } = await service.changePostStatus('org1', 'post1', 'schedule');

      expect(state).toBe('DRAFT');
      expect(repository.changeState.mock.calls.at(-1)).toEqual(['post1', 'DRAFT']);
      expect(repository.changeState.mock.calls.filter(([, to]) => to === 'DRAFT')).toHaveLength(2);
      expect(start).not.toHaveBeenCalled();
    });

    it('another organization cannot move the post or touch its approval', async () => {
      const { service, approvals, repository } = setup();
      repository.getPostById.mockResolvedValue(null);

      await expect(service.changeDate('org2', 'post1', FUTURE)).rejects.toThrow('not found');

      expect(approvals.beforeMove).not.toHaveBeenCalled();
      expect(repository.changeDate).not.toHaveBeenCalled();
    });

    it('changing only the date of a live post skips the approval rules', async () => {
      const { service, approvals } = setup('PUBLISHED');

      await service.changeDate('org1', 'post1', FUTURE, 'update');

      expect(approvals.beforeMove).not.toHaveBeenCalled();
    });
  });

  describe('deciding', () => {
    const realFetch = global.fetch;
    const secret = process.env.RECAPTCHA_SECRET_KEY;
    const captcha = (success: boolean) => {
      process.env.RECAPTCHA_SECRET_KEY = 'secret';
      global.fetch = jest.fn(async () => ({ json: async () => ({ success }) })) as any;
    };
    afterEach(() => {
      global.fetch = realFetch;
      if (secret === undefined) delete process.env.RECAPTCHA_SECRET_KEY;
      else process.env.RECAPTCHA_SECRET_KEY = secret;
    });
    const body = (extra: Record<string, any> = {}) =>
      ({ decision: 'approve', version: 1, name: ' Maria ', recaptchaToken: 'token', token: 'secret', ...extra } as any);

    it('approving starts the publish run and tells the team in the digest', async () => {
      captcha(true);
      const { service, approvals, start, notify } = setup();

      await expect(service.decideAsClient('post1', body(), 'ip')).resolves.toEqual({ late: false });

      expect(approvals.decide).toHaveBeenCalledWith('post1', 1, 'approve', { name: 'Maria', note: undefined });
      expect(start).toHaveBeenCalledTimes(1);
      const [orgId, , , sendEmail, digest, type] = notify.mock.calls[0];
      expect([orgId, sendEmail, digest, type]).toEqual(['org1', true, true, 'success']);
    });

    it.each([undefined, 'guess'])('a preview link cannot answer (token %s)', async (token) => {
      captcha(true);
      const { service, approvals } = setup();

      await expect(service.decideAsClient('part2', body({ token }), 'ip')).rejects.toThrow('cannot approve');
      await expect(service.getClientApproval('part2', token)).resolves.toBeNull();

      expect(approvals.isClientLink).toHaveBeenCalledWith('post1', token);
      // captcha answers are single use, so it is not spent on a wrong link
      expect(global.fetch).not.toHaveBeenCalled();
      expect(approvals.decide).not.toHaveBeenCalled();
    });

    it('a late approval starts nothing and asks the team for a new time', async () => {
      captcha(true);
      const { service, approvals, start, notify } = setup();
      approvals.decide.mockResolvedValue({ id: 'post1', organizationId: 'org1', late: true });

      await service.decideAsClient('post1', body(), 'ip');

      expect(start).not.toHaveBeenCalled();
      expect(notify.mock.calls[0][2]).toContain('Pick a new time');
    });

    it('asking for changes stops the publish run', async () => {
      captcha(true);
      const { service, start, getHandle, terminate } = setup('QUEUE');

      await service.decideAsClient('post1', body({ decision: 'changes', note: 'Wrong price' }), 'ip');

      expect(getHandle).toHaveBeenCalledWith('post_post1');
      expect(terminate).toHaveBeenCalled();
      expect(start).not.toHaveBeenCalled();
    });

    it('team messages never contain what the client typed', async () => {
      captcha(true);
      const { service, notify } = setup();

      await service.decideAsClient(
        'post1',
        body({ decision: 'changes', name: '<b>Eve</b>', note: '<a href="x">click</a>' }),
        'ip'
      );

      expect(JSON.stringify(notify.mock.calls)).not.toMatch(/Eve|click/);
    });

    it('nothing is saved when the captcha fails or is not set up', async () => {
      const { service, approvals } = setup();
      captcha(false);
      await expect(service.decideAsClient('post1', body(), 'ip')).rejects.toThrow('Captcha');
      delete process.env.RECAPTCHA_SECRET_KEY;
      await expect(service.decideAsClient('post1', body(), 'ip')).rejects.toThrow(
        'Approving by link is not available'
      );

      expect(approvals.decide).not.toHaveBeenCalled();
    });

    it('a link to a later part of a thread decides on the whole thread', async () => {
      captcha(true);
      const { service, approvals } = setup();

      await service.decideAsClient('part2', body(), 'ip');

      expect(approvals.decide.mock.calls[0][0]).toBe('post1');
    });

    it('a teammate approves under their own name, without a message to the team', async () => {
      const { service, approvals, notify, start } = setup();

      await service.approveAsTeam('org1', { id: 'user1', name: 'Dana', lastName: 'Lee' }, 'post1', 1);

      expect(approvals.decide).toHaveBeenCalledWith('post1', 1, 'approve', {
        userId: 'user1',
        name: 'Dana Lee',
      });
      expect(start).toHaveBeenCalledTimes(1);
      expect(notify).not.toHaveBeenCalled();
    });

    it('another organization can neither see nor approve through the team routes', async () => {
      const { service, repository, approvals } = setup();
      repository.getPostById.mockResolvedValue(null);

      await expect(service.approveAsTeam('org2', { id: 'user2' }, 'post1', 1)).rejects.toThrow('not found');
      await expect(service.getApproval('post1', 'org2')).rejects.toThrow('not found');

      expect(approvals.decide).not.toHaveBeenCalled();
    });

    it('the status of a thread part is the status of the thread', async () => {
      const { service } = setup();

      await expect(service.getApproval('part2', 'org1')).resolves.toMatchObject({ id: 'post1', token: 'secret' });
      await expect(service.getClientApproval('part2', 'secret')).resolves.toMatchObject({ id: 'post1' });
    });

    it('a deleted post has no approval to show', async () => {
      const { service, repository } = setup();
      repository.getPost.mockResolvedValue(null);

      await expect(service.getApproval('post1', 'org1')).resolves.toBeNull();
      await expect(service.getClientApproval('post1', 'secret')).resolves.toBeNull();
    });
  });

  it('the public preview returns exactly these fields, for the whole thread', async () => {
    const { service, repository } = setup();
    const row = (id: string, parentPostId: string | null, childrenPost: any[]) => ({
      id,
      parentPostId,
      childrenPost,
      content: 'Hello',
      image: '[]',
      publishDate: new Date(FUTURE),
      creationMethod: 'WEB',
      organizationId: 'org1',
      settings: JSON.stringify({ title: 'Bread', privateNote: 'secret' }),
      error: 'internal failure',
      group: 'group1',
      batchId: 'batch1',
      integration: { id: 'channel1', name: 'Bakery', picture: '/p.png', providerIdentifier: 'bluesky', profile: 'bakery', token: 'secret' },
    });
    repository.getPost.mockImplementation(async (id: string) =>
      id === 'part2' ? row('part2', 'post1', []) : row('post1', null, [{ id: 'part2' }])
    );

    const preview = await service.getPublicPreview('part2');

    expect(preview.map((post) => post.id)).toEqual(['post1', 'part2']);
    expect(Object.keys(preview[0]).sort()).toEqual([
      'content',
      'creationMethod',
      'id',
      'image',
      'integration',
      'organizationId',
      'publishDate',
      'shownSettings',
      'waitsForAnswer',
    ]);
    expect(preview.map((post) => post.waitsForAnswer)).toEqual([true, true]);
    expect(Object.keys(preview[0].integration!).sort()).toEqual([
      'id',
      'name',
      'network',
      'picture',
      'profile',
      'providerIdentifier',
    ]);
    expect(preview[0].shownSettings).toEqual(['Bread']);
  });
});
