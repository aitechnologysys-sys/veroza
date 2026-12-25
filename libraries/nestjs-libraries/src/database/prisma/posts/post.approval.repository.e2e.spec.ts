/**
 * Approval decisions against a real Postgres: only one of several wins, and
 * the post's own state always moves with it.
 * Skipped unless DB_E2E_DATABASE_URL points at a throwaway database with the
 * schema pushed (CI does this; locally see the test-local skill).
 */
import { randomUUID } from 'crypto';
import { PostApprovalStatus, PrismaClient, State } from '@prisma/client';
import { PostApprovalRepository } from '@gitroom/nestjs-libraries/database/prisma/posts/post.approval.repository';

const DATABASE_URL = process.env.DB_E2E_DATABASE_URL;
const describeDb = DATABASE_URL ? describe : describe.skip;

const NOW = new Date('2027-01-08T10:00:00Z');
const LATER = new Date('2027-01-08T17:00:00Z');
const EARLIER = new Date('2027-01-08T09:00:00Z');
const CLIENT = { name: 'Maria' };

describeDb('PostApprovalRepository (real Postgres)', () => {
  let prisma: PrismaClient;
  let repository: PostApprovalRepository;

  beforeAll(() => {
    prisma = new PrismaClient({ datasources: { db: { url: DATABASE_URL } } });
    const wrap = { model: prisma } as any;
    repository = new PostApprovalRepository(wrap, wrap, wrap);
  });

  afterAll(() => prisma.$disconnect());

  const createPost = async (
    status: PostApprovalStatus = 'WAITING',
    post: { state?: State; publishDate?: Date; deletedAt?: Date } = {}
  ) => {
    const organization = await prisma.organization.create({
      data: { name: `e2e-org-${randomUUID()}` },
    });
    const integration = await prisma.integration.create({
      data: {
        internalId: randomUUID(),
        organizationId: organization.id,
        name: 'Bakery',
        providerIdentifier: 'bluesky',
        type: 'social',
        token: 'token',
      },
    });
    const { id: postId, group } = await prisma.post.create({
      data: {
        state: 'DRAFT',
        publishDate: LATER,
        organizationId: organization.id,
        integrationId: integration.id,
        content: 'Hello',
        group: randomUUID(),
        ...post,
      },
    });
    const approval = await repository.ask(
      organization.id,
      postId,
      status,
      'fingerprint',
      '{}'
    );
    return { id: approval.id, postId, group, orgId: organization.id };
  };

  const stateOf = async (postId: string) => ({
    post: (await prisma.post.findUnique({ where: { id: postId } }))!.state,
    approval: (await repository.getByPost(postId))!.status,
  });

  const approve = (id: string, version = 1) =>
    repository.decide(id, version, 'approve', ['WAITING', 'CHANGES'], NOW, CLIENT);
  const askForChanges = (id: string) =>
    repository.decide(
      id,
      1,
      'changes',
      ['WAITING', 'CHANGES', 'MISSED', 'APPROVED'],
      NOW,
      { ...CLIENT, note: 'Wrong price' }
    );

  it('approving in time queues the post and records the name', async () => {
    const { id, postId } = await createPost();

    const decided = await approve(id);

    expect(decided).toMatchObject({ id: postId, late: false });
    await expect(stateOf(postId)).resolves.toEqual({
      post: 'QUEUE',
      approval: 'APPROVED',
    });
    const history = await repository.getHistory(id);
    expect(history.map((e) => [e.type, e.version, e.name])).toEqual([
      ['ASKED', 1, null],
      ['APPROVED', 1, 'Maria'],
    ]);
  });

  it('two approvals at once: only the first one counts', async () => {
    const { id } = await createPost();

    const results = await Promise.all(Array.from({ length: 6 }, () => approve(id)));

    expect(results.filter(Boolean)).toHaveLength(1);
    await expect(repository.getHistory(id)).resolves.toHaveLength(2);
  });

  it('a late approval never queues the post', async () => {
    const { id, postId } = await createPost('WAITING', { publishDate: EARLIER });

    await expect(approve(id)).resolves.toMatchObject({ late: true });

    await expect(stateOf(postId)).resolves.toEqual({
      post: 'DRAFT',
      approval: 'MISSED',
    });
  });

  it('asking for changes keeps the post on hold and stores the note', async () => {
    const { id, postId } = await createPost();

    await askForChanges(id);

    await expect(stateOf(postId)).resolves.toEqual({
      post: 'DRAFT',
      approval: 'CHANGES',
    });
    const history = await repository.getHistory(id);
    expect(history[1]).toMatchObject({ type: 'CHANGES', note: 'Wrong price' });
  });

  it('taking back an approval returns the scheduled post to draft', async () => {
    const { id, postId } = await createPost();
    await approve(id);

    await askForChanges(id);

    await expect(stateOf(postId)).resolves.toEqual({
      post: 'DRAFT',
      approval: 'CHANGES',
    });
  });

  it('an approval can no longer be taken back once its time has come', async () => {
    const { id, postId } = await createPost('APPROVED', {
      state: 'QUEUE',
      publishDate: EARLIER,
    });

    await expect(askForChanges(id)).resolves.toBeNull();

    await expect(stateOf(postId)).resolves.toEqual({
      post: 'QUEUE',
      approval: 'APPROVED',
    });
  });

  it.each([
    ['published', { state: 'PUBLISHED' as State }],
    ['deleted', { deletedAt: EARLIER }],
  ])('refuses decisions on a %s post and changes nothing', async (_name, post) => {
    const { id, postId } = await createPost('WAITING', post);
    const before = await stateOf(postId);

    await expect(approve(id)).resolves.toBeNull();
    await expect(askForChanges(id)).resolves.toBeNull();

    await expect(stateOf(postId)).resolves.toEqual(before);
    await expect(repository.getHistory(id)).resolves.toHaveLength(1);
  });

  it.each(['NOT_ASKED', 'OFF'] as PostApprovalStatus[])(
    'refuses a client decision when the status is %s',
    async (status) => {
      const { id } = await createPost(status);

      await expect(approve(id)).resolves.toBeNull();
      await expect(askForChanges(id)).resolves.toBeNull();
    }
  );

  it('refuses an approval of an older version', async () => {
    const { id, postId } = await createPost();
    await repository.startSaving(id);
    await repository.askAgain(id, 2, postId, 'WAITING', 'new', '{}');

    await expect(approve(id, 1)).resolves.toBeNull();
    await expect(approve(id, 2)).resolves.not.toBeNull();
  });

  it('refuses an approval while an edit is being saved', async () => {
    const { id, postId } = await createPost();
    const { version } = await repository.startSaving(id);

    await expect(approve(id, 1)).resolves.toBeNull();
    await expect(approve(id, version)).resolves.toBeNull();

    await expect(stateOf(postId)).resolves.toMatchObject({ post: 'DRAFT' });
  });

  it('finds the approval by group only inside its own organization', async () => {
    const mine = await createPost();
    const other = await createPost();

    await expect(
      repository.getByGroup(mine.orgId, mine.group)
    ).resolves.toMatchObject({ id: mine.id });
    await expect(repository.getByGroup(other.orgId, mine.group)).resolves.toBeNull();
  });
});
