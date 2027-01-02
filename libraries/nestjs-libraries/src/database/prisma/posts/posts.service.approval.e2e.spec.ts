/**
 * Saving and approving posts through the real services and a real Postgres;
 * only the publish runs are faked.
 * Skipped unless DB_E2E_DATABASE_URL points at a throwaway database with the
 * schema pushed (CI does this; locally see the test-local skill).
 */
import { EncryptionService } from '@gitroom/nestjs-libraries/services/encryption.service';
import 'reflect-metadata';
// Pulled in through the service's imports; its jsdom ships ESM Jest can't load.
jest.mock('isomorphic-dompurify', () => ({
  __esModule: true,
  default: { sanitize: (html: string) => html, addHook: () => undefined },
}));
import { randomUUID } from 'crypto';
import { PrismaClient } from '@prisma/client';
import { PostApprovalRepository } from '@gitroom/nestjs-libraries/database/prisma/posts/post.approval.repository';
import { PostApprovalService } from '@gitroom/nestjs-libraries/database/prisma/posts/post.approval.service';
import { PostsRepository } from '@gitroom/nestjs-libraries/database/prisma/posts/posts.repository';
import { PostsService } from '@gitroom/nestjs-libraries/database/prisma/posts/posts.service';

const DATABASE_URL = process.env.DB_E2E_DATABASE_URL;
const describeDb = DATABASE_URL ? describe : describe.skip;

const FUTURE = '2100-01-08T17:00:00';
const TEAMMATE = { id: 'user1', name: 'Dana' };

describeDb('Client approval, from save to schedule (real Postgres)', () => {
  let prisma: PrismaClient;
  let posts: PostsService;
  let repository: PostsRepository;
  const start = jest.fn(async (..._args: any[]): Promise<any> => undefined);
  let terminate: (runId?: string) => void = () => undefined;

  beforeAll(() => {
    prisma = new PrismaClient({ datasources: { db: { url: DATABASE_URL } } });
    const wrap = { model: prisma } as any;
    repository = new PostsRepository(wrap, wrap, wrap, wrap, wrap, wrap, new EncryptionService());
    posts = new PostsService(
      repository,
      { getSocialIntegration: () => undefined } as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      { client: { getRawClient: () => ({ workflow: { list: () => [], start, getHandle: (_id: string, runId?: string) => ({ terminate: async () => terminate(runId) }) } }) } } as any,
      {} as any,
      new PostApprovalService(new PostApprovalRepository(wrap, wrap, wrap), {
        getSubscription: async () => ({ subscriptionTier: 'TEAM' }),
      } as any),
      { inAppNotification: async () => undefined } as any
    );
    jest.spyOn(posts, 'validatePosts').mockResolvedValue([
      { valid: true, errors: true, tooLong: false, emptyContent: false },
    ] as any);
  });
  beforeEach(() => start.mockClear());
  afterAll(() => prisma.$disconnect());

  // A save does not wait for the publish run it starts
  const inBackground = () => new Promise((resolve) => setTimeout(resolve, 200));

  const createChannels = async (count = 1) => {
    const { id: orgId } = await prisma.organization.create({
      data: { name: `e2e-org-${randomUUID()}` },
    });
    const channels = await Promise.all(
      Array.from({ length: count }, () =>
        prisma.integration.create({
          data: {
            internalId: randomUUID(),
            organizationId: orgId,
            name: 'Bakery',
            providerIdentifier: 'bluesky',
            type: 'social',
            token: 'token',
          },
        })
      )
    );
    return { orgId, channels: channels.map((channel) => channel.id) };
  };

  const save = (
    orgId: string,
    type: string,
    items: { channel: string; parts: { id?: string; content: string }[]; group?: string }[],
    needsApproval?: boolean
  ) =>
    posts.createPost(
      orgId,
      {
        type,
        date: FUTURE,
        shortLink: false,
        tags: [],
        needsApproval,
        posts: items.map(({ channel, parts, group }) => ({
          integration: { id: channel },
          group,
          settings: { __type: 'bluesky' },
          value: parts.map((part) => ({ image: [], ...part })),
        })),
      } as any,
      'WEB'
    );

  const read = async (postId: string) => {
    const post = await prisma.post.findUnique({
      where: { id: postId },
      include: { approval: true },
    });
    return {
      state: post!.state,
      status: post!.approval?.status,
      version: post!.approval?.version,
      group: post!.group,
    };
  };

  it('waits, gets approved once, and starts exactly one publish run', async () => {
    const { orgId, channels } = await createChannels();
    const [{ postId }] = await save(
      orgId,
      'schedule',
      [{ channel: channels[0], parts: [{ content: 'Hello' }] }],
      true
    );
    await expect(read(postId)).resolves.toMatchObject({ state: 'DRAFT', status: 'WAITING', version: 1 });
    expect(start).not.toHaveBeenCalled();

    const results = await Promise.allSettled(
      Array.from({ length: 4 }, () => posts.approveAsTeam(orgId, TEAMMATE, postId, 1))
    );

    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    await expect(read(postId)).resolves.toMatchObject({ state: 'QUEUE', status: 'APPROVED' });
    expect(start).toHaveBeenCalledTimes(1);
  });

  it("editing one channel keeps the other channel's approval", async () => {
    const { orgId, channels } = await createChannels(2);
    const saved = await save(
      orgId,
      'schedule',
      channels.map((channel) => ({ channel, parts: [{ content: 'Hello' }] })),
      true
    );
    for (const { postId } of saved) {
      await posts.approveAsTeam(orgId, TEAMMATE, postId, 1);
    }
    const [first, second] = saved.map((s) => s.postId);

    await save(orgId, 'schedule', [
      { channel: channels[0], parts: [{ id: first, content: 'Edited' }], group: (await read(first)).group },
      { channel: channels[1], parts: [{ id: second, content: 'Hello' }], group: (await read(second)).group },
    ]);

    await expect(read(first)).resolves.toMatchObject({ state: 'DRAFT', status: 'WAITING', version: 2 });
    await expect(read(second)).resolves.toMatchObject({ state: 'QUEUE', status: 'APPROVED', version: 1 });
  });

  it('an edit to a later part of an approved thread asks again', async () => {
    const { orgId, channels } = await createChannels();
    const [{ postId }] = await save(
      orgId,
      'schedule',
      [{ channel: channels[0], parts: [{ content: 'One' }, { content: 'Two' }] }],
      true
    );
    const part = await prisma.post.findFirst({ where: { parentPostId: postId } });
    // The link of a later part stands for the whole thread
    await posts.approveAsTeam(orgId, TEAMMATE, part!.id, 1);
    await expect(read(postId)).resolves.toMatchObject({ state: 'QUEUE' });

    await save(orgId, 'schedule', [
      {
        channel: channels[0],
        group: (await read(postId)).group,
        parts: [{ id: postId, content: 'One' }, { id: part!.id, content: 'Three' }],
      },
    ]);

    await expect(read(postId)).resolves.toMatchObject({ state: 'DRAFT', status: 'WAITING' });
  });

  it('a post that gets a new id still needs its approval', async () => {
    const { orgId, channels } = await createChannels();
    const [{ postId }] = await save(
      orgId,
      'schedule',
      [{ channel: channels[0], parts: [{ content: 'Hello' }] }],
      true
    );
    const { group } = await read(postId);

    const [{ postId: newId }] = await save(orgId, 'schedule', [
      { channel: channels[0], parts: [{ content: 'Written by AI' }], group },
    ]);

    expect(newId).not.toBe(postId);
    await expect(read(newId)).resolves.toMatchObject({ state: 'DRAFT', status: 'WAITING', version: 2 });
    await expect(read(postId)).resolves.toMatchObject({ status: undefined });
  });

  it('the same text under a new id, saved as a draft, is not put on the schedule', async () => {
    const { orgId, channels } = await createChannels();
    const [{ postId }] = await save(
      orgId,
      'schedule',
      [{ channel: channels[0], parts: [{ content: 'Hello' }] }],
      true
    );
    const { group } = await read(postId);

    const [{ postId: newId }] = await save(orgId, 'draft', [
      { channel: channels[0], parts: [{ content: 'Hello' }], group },
    ]);

    await expect(read(newId)).resolves.toMatchObject({ state: 'DRAFT', status: 'WAITING', version: 1 });
    await posts.approveAsTeam(orgId, TEAMMATE, newId, 1);
    await expect(read(newId)).resolves.toMatchObject({ state: 'QUEUE', status: 'APPROVED' });
  });

  it('a live post that gets a new id is not published a second time', async () => {
    const { orgId, channels } = await createChannels();
    const [{ postId }] = await save(
      orgId,
      'schedule',
      [{ channel: channels[0], parts: [{ content: 'Hello' }] }],
      true
    );
    await posts.approveAsTeam(orgId, TEAMMATE, postId, 1);
    await prisma.post.update({ where: { id: postId }, data: { state: 'PUBLISHED' } });
    const { group } = await read(postId);

    const [{ postId: newId }] = await save(orgId, 'update', [
      { channel: channels[0], parts: [{ content: 'Hello' }], group },
    ]);

    expect(newId).not.toBe(postId);
    await expect(read(newId)).resolves.toMatchObject({ state: 'DRAFT' });
  });

  it('moving a waiting post keeps it waiting, at the new time', async () => {
    const { orgId, channels } = await createChannels();
    const [{ postId }] = await save(
      orgId,
      'schedule',
      [{ channel: channels[0], parts: [{ content: 'Hello' }] }],
      true
    );

    const moved = await posts.changeDate(orgId, postId, '2100-02-01T10:00:00');

    expect(moved.publishDate.toISOString()).toContain('2100-02-01');
    await expect(read(postId)).resolves.toMatchObject({ state: 'DRAFT', status: 'WAITING', version: 1 });
  });

  it('posts without the switch are scheduled as before', async () => {
    const { orgId, channels } = await createChannels();

    const [{ postId }] = await save(orgId, 'schedule', [
      { channel: channels[0], parts: [{ content: 'Hello' }] },
    ]);

    await expect(read(postId)).resolves.toMatchObject({ state: 'QUEUE', status: undefined });
    await inBackground();
    expect(start).toHaveBeenCalledTimes(1);
  });

  it('the link keeps working for the next version, and is different for every post', async () => {
    const { orgId, channels } = await createChannels();
    const item = (id?: string, content = 'Hello') => [{ channel: channels[0], parts: [{ id, content }] }];
    const [first] = await save(orgId, 'schedule', item(), true);
    const [other] = await save(orgId, 'schedule', item(), true);

    const [again] = await save(orgId, 'schedule', item(first.postId, 'Edited'));

    expect(again).toMatchObject({ postId: first.postId, approvalToken: first.approvalToken });
    expect(first.approvalToken).toHaveLength(36);
    expect(other.approvalToken).not.toBe(first.approvalToken);
    await expect(posts.getClientApproval(first.postId, first.approvalToken)).resolves.toMatchObject({ version: 2 });
    await expect(posts.getClientApproval(first.postId, other.approvalToken)).resolves.toBeNull();
  });

  it('another organization cannot approve', async () => {
    const { orgId, channels } = await createChannels();
    const other = await createChannels();
    const [{ postId }] = await save(
      orgId,
      'schedule',
      [{ channel: channels[0], parts: [{ content: 'Hello' }] }],
      true
    );

    await expect(posts.approveAsTeam(other.orgId, TEAMMATE, postId, 1)).rejects.toThrow('not found');

    await expect(read(postId)).resolves.toMatchObject({ state: 'DRAFT', status: 'WAITING' });
  });

  it('an approval that arrives while the unchanged post is saved again counts', async () => {
    const { orgId, channels } = await createChannels();
    const item = { channel: channels[0], parts: [{ content: 'Hello' }] };
    const [{ postId }] = await save(orgId, 'schedule', [item], true);
    const { group } = await read(postId);
    const write = repository.createOrUpdatePost.bind(repository);
    jest.spyOn(repository, 'createOrUpdatePost').mockImplementationOnce(async (...args) => {
      await posts.approveAsTeam(orgId, TEAMMATE, postId, 1);
      return write(...args);
    });

    await save(orgId, 'schedule', [
      { channel: channels[0], parts: [{ id: postId, content: 'Hello' }], group },
    ]);

    await expect(read(postId)).resolves.toMatchObject({ state: 'QUEUE', status: 'APPROVED' });
  });

  it.each([
    ['approved', undefined, { state: 'QUEUE', status: 'APPROVED', version: 1 }],
    ['waiting', false, { state: 'DRAFT', status: 'WAITING', version: 1 }],
  ])('a save that fails halfway leaves the %s post as it was', async (before, needsApproval, expected) => {
    const { orgId, channels } = await createChannels();
    const [{ postId }] = await save(
      orgId,
      'schedule',
      [{ channel: channels[0], parts: [{ content: 'Hello' }] }],
      true
    );
    if (before === 'approved') {
      await posts.approveAsTeam(orgId, TEAMMATE, postId, 1);
    }
    start.mockClear();
    const open = repository.inTransaction.bind(repository);
    jest.spyOn(repository, 'inTransaction').mockImplementationOnce((tx) => {
      const inside = open(tx);
      const write = inside.createOrUpdatePost.bind(inside);
      inside.createOrUpdatePost = async (...args) => {
        await write(...args);
        throw new Error('database went away');
      };
      return inside;
    });
    const edit = () =>
      save(
        orgId,
        'schedule',
        [{ channel: channels[0], parts: [{ id: postId, content: 'Edited' }] }],
        needsApproval
      );

    await expect(edit()).rejects.toThrow('database went away');

    await expect(read(postId)).resolves.toMatchObject(expected);
    const post = await prisma.post.findUnique({
      where: { id: postId },
      include: { approval: { include: { events: true } } },
    });
    expect(post!.content).toBe('Hello');
    expect(post!.approval!.events.filter((e) => e.type !== 'APPROVED')).toHaveLength(1);
    expect(start).not.toHaveBeenCalled();

    // and the same save works once the database is back
    await edit();
    await expect(read(postId)).resolves.toMatchObject(
      needsApproval === false ? { state: 'QUEUE', status: 'OFF' } : { state: 'DRAFT', status: 'WAITING', version: 2 }
    );
  });

  it('an approval that arrives while new text is saved waits, and is refused', async () => {
    const { orgId, channels } = await createChannels();
    const [{ postId }] = await save(
      orgId,
      'schedule',
      [{ channel: channels[0], parts: [{ content: 'Hello' }] }],
      true
    );
    const open = repository.inTransaction.bind(repository);
    let approval: Promise<unknown> | undefined;
    jest.spyOn(repository, 'inTransaction').mockImplementationOnce((tx) => {
      approval = posts.approveAsTeam(orgId, TEAMMATE, postId, 1).catch((err) => err);
      return open(tx);
    });

    await save(orgId, 'schedule', [
      { channel: channels[0], parts: [{ id: postId, content: 'Edited' }] },
    ]);

    expect(String(await approval)).toContain('changed since');
    await expect(read(postId)).resolves.toMatchObject({ state: 'DRAFT', status: 'WAITING', version: 2 });
  });

  it('a post approved while its time is changed gets a run for the new time', async () => {
    const { orgId, channels } = await createChannels();
    const [{ postId }] = await save(
      orgId,
      'schedule',
      [{ channel: channels[0], parts: [{ content: 'Hello' }] }],
      true
    );
    const dates: string[] = [];
    start.mockImplementation(async () => {
      dates.push((await prisma.post.findUnique({ where: { id: postId } }))!.publishDate.toISOString());
      return undefined;
    });
    const write = repository.createOrUpdatePost.bind(repository);
    jest.spyOn(repository, 'createOrUpdatePost').mockImplementationOnce(async (type, org, _date, ...rest) => {
      await posts.approveAsTeam(orgId, TEAMMATE, postId, 1);
      return write(type, org, '2100-02-01T10:00:00', ...rest);
    });

    await save(orgId, 'schedule', [
      { channel: channels[0], parts: [{ id: postId, content: 'Hello' }] },
    ]);
    await inBackground();
    start.mockImplementation(async () => undefined);

    expect(dates.map((date) => date.slice(0, 10))).toEqual(['2100-01-08', '2100-02-01']);
  });

  it('approving and asking for changes at the same time leaves the post and its run in step', async () => {
    jest.spyOn(posts as any, 'verifyRecaptcha').mockResolvedValue(undefined);
    const { orgId, channels } = await createChannels();
    for (let round = 0; round < 10; round++) {
      const [{ postId, approvalToken }] = await save(
        orgId,
        'schedule',
        [{ channel: channels[0], parts: [{ content: 'Hello' }] }],
        true
      );
      let running: string | undefined;
      start.mockImplementation(async () => ({ firstExecutionRunId: (running = randomUUID()) }));
      terminate = (runId) => {
        if (!runId || runId === running) running = undefined;
      };

      await Promise.allSettled([
        posts.approveAsTeam(orgId, TEAMMATE, postId, 1),
        posts.decideAsClient(postId, { decision: 'changes', version: 1, name: 'Maria', note: 'No', token: approvalToken }, 'ip'),
      ]);

      const { state, status } = await read(postId);
      expect([state, status]).toEqual(state === 'QUEUE' ? ['QUEUE', 'APPROVED'] : ['DRAFT', 'CHANGES']);
      expect(!!running).toBe(state === 'QUEUE');
    }
    start.mockImplementation(async () => undefined);
    terminate = () => undefined;
  });

  it.each([
    ['ERROR', 'WAITING'],
    ['ERROR', 'CHANGES'],
    ['DRAFT', 'SAVING'],
    ['QUEUE', 'SAVING'],
  ] as const)('scheduling a stuck post again (%s, %s) asks the client again', async (state, status) => {
    const { orgId, channels } = await createChannels();
    const post = { channel: channels[0], parts: [{ content: 'Stuck' }] };
    const [{ postId }] = await save(orgId, 'schedule', [post], true);
    const { group } = await read(postId);
    await prisma.post.update({ where: { id: postId }, data: { state } });
    await prisma.postApproval.update({ where: { postId }, data: { status } });

    await save(orgId, 'schedule', [{ ...post, group, parts: [{ id: postId, content: 'Stuck' }] }], true);

    await expect(read(postId)).resolves.toMatchObject({ state: 'DRAFT', status: 'WAITING' });
    expect(start).not.toHaveBeenCalled();
  });

  it('a past post that waits for someone stays in the list for a month, other past drafts do not', async () => {
    const { orgId, channels } = await createChannels();
    const [{ postId: waiting }] = await save(
      orgId,
      'schedule',
      [{ channel: channels[0], parts: [{ content: 'Waiting' }] }],
      true
    );
    const [{ postId: plain }] = await save(orgId, 'draft', [
      { channel: channels[0], parts: [{ content: 'Plain' }] },
    ]);
    await prisma.post.updateMany({
      where: { id: { in: [waiting, plain] } },
      data: { publishDate: new Date(Date.now() - 24 * 3600 * 1000) },
    });
    const [{ postId: forgotten }] = await save(
      orgId,
      'schedule',
      [{ channel: channels[0], parts: [{ content: 'Forgotten' }] }],
      true
    );
    await prisma.post.update({
      where: { id: forgotten },
      data: { publishDate: new Date('2020-01-01T10:00:00Z') },
    });

    for (const state of ['all', 'draft'] as const) {
      const list = await repository.getPostsList(orgId, { state } as any);

      expect(list.posts.map((post) => [post.id, post.approval?.status])).toEqual([[waiting, 'WAITING']]);
      expect(list.total).toBe(1);
    }
    expect((await repository.getPostsList(orgId, { state: 'scheduled' } as any)).posts).toEqual([]);
  });
});
