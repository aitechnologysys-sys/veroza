/**
 * Which posts the hourly sweep may publish, against a real Postgres.
 * Skipped unless DB_E2E_DATABASE_URL points at a throwaway database with the
 * schema pushed (CI does this; locally see the test-local skill).
 */
import { EncryptionService } from '@gitroom/nestjs-libraries/services/encryption.service';
import { randomUUID } from 'crypto';
import { PostApprovalStatus, PrismaClient, State } from '@prisma/client';
import { PostsRepository } from '@gitroom/nestjs-libraries/database/prisma/posts/posts.repository';

const DATABASE_URL = process.env.DB_E2E_DATABASE_URL;
const describeDb = DATABASE_URL ? describe : describe.skip;

const HOUR = 60 * 60 * 1000;

describeDb('Hourly sweep for missed posts (real Postgres)', () => {
  let prisma: PrismaClient;
  let repository: PostsRepository;

  beforeAll(() => {
    prisma = new PrismaClient({ datasources: { db: { url: DATABASE_URL } } });
    const wrap = { model: prisma } as any;
    repository = new PostsRepository(wrap, wrap, wrap, wrap, wrap, wrap, new EncryptionService());
  });

  afterAll(() => prisma.$disconnect());

  it('returns missed scheduled posts and no drafts', async () => {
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
    const missedPost = (state: State) =>
      prisma.post.create({
        data: {
          state,
          publishDate: new Date(Date.now() - HOUR),
          organizationId: organization.id,
          integrationId: integration.id,
          content: 'Hello',
          group: randomUUID(),
        },
      });
    const scheduled = await missedPost('QUEUE');
    await missedPost('DRAFT');

    const found = await repository.searchForMissingThreeHoursPosts();

    expect(
      found
        .filter((post) => post.organizationId === organization.id)
        .map((post) => post.id)
    ).toEqual([scheduled.id]);
  });
});

describeDb('Posts that need the client (real Postgres)', () => {
  let prisma: PrismaClient;
  let repository: PostsRepository;

  beforeAll(() => {
    prisma = new PrismaClient({ datasources: { db: { url: DATABASE_URL } } });
    const wrap = { model: prisma } as any;
    repository = new PostsRepository(wrap, wrap, wrap, wrap, wrap, wrap, new EncryptionService());
  });

  afterAll(() => prisma.$disconnect());

  const createOrganization = async () => {
    const { id } = await prisma.organization.create({
      data: { name: `e2e-org-${randomUUID()}` },
    });
    const createChannel = (more = {}) =>
      prisma.integration.create({
        data: {
          internalId: randomUUID(),
          organizationId: id,
          name: 'Bakery',
          providerIdentifier: 'bluesky',
          type: 'social',
          token: 'token',
          ...more,
        },
      });
    const integration = await createChannel();
    const post = (
      content: string,
      hours: number,
      status?: PostApprovalStatus,
      more = {}
    ) =>
      prisma.post.create({
        data: {
          state: 'DRAFT',
          publishDate: new Date(Date.now() + hours * HOUR),
          organizationId: id,
          integrationId: integration.id,
          content,
          group: randomUUID(),
          ...(status && {
            approval: {
              create: {
                organizationId: id,
                status,
                version: 2,
                fingerprint: 'f',
              },
            },
          }),
          ...more,
        },
      });
    return { id, post, createChannel };
  };

  const listed = async (orgId: string, query = {}) => {
    const { posts } = await repository.getPostsList(orgId, {
      state: 'needs-client',
      ...query,
    } as any);
    return posts.map((post) => post.content);
  };

  it('lists refused and half-saved posts, whatever their state', async () => {
    const { id, post } = await createOrganization();
    await post('refused', -1, 'WAITING', { state: 'ERROR' });
    await post('refused with changes', 1, 'CHANGES', { state: 'ERROR' });
    await post('half-saved draft', 2, 'SAVING');
    await post('half-saved on the schedule', 3, 'SAVING', { state: 'QUEUE' });
    await post('half-saved and failed', 4, 'SAVING', { state: 'ERROR' });
    await post('failed after a yes', 5, 'APPROVED', { state: 'ERROR' });
    await post('failed without a client', 6, undefined, { state: 'ERROR' });
    await post('went out', -2, 'SAVING', { state: 'PUBLISHED' });

    expect(await listed(id)).toEqual([
      'refused',
      'refused with changes',
      'half-saved draft',
      'half-saved on the schedule',
      'half-saved and failed',
    ]);
  });

  it('leaves out what was never sent, switched off, repeats or lost its channel', async () => {
    const { id, post, createChannel } = await createOrganization();
    const gone = await createChannel({ deletedAt: new Date() });
    await post('not sent yet', 24, 'NOT_ASKED');
    await post('switched off', 24, 'OFF');
    await post('repeats', 24, 'WAITING', { intervalInDays: 7 });
    await post('channel is gone', 24, 'WAITING', { integrationId: gone.id });

    expect(await listed(id)).toEqual([]);
  });

  it('goes back 60 days, and forward without an end', async () => {
    const { id, post } = await createOrganization();
    await post('61 days ago', -61 * 24, 'WAITING');
    await post('59 days ago', -59 * 24, 'MISSED');
    await post('in two years', 2 * 365 * 24, 'WAITING');

    expect(await listed(id)).toEqual(['59 days ago', 'in two years']);
    expect(await listed(id, { state: 'draft' })).toEqual(['in two years']);
  });

  it('only shows the posts of the chosen client', async () => {
    const { id, post, createChannel } = await createOrganization();
    const other = await createOrganization();
    const customerOf = (orgId: string, name: string) =>
      prisma.customer.create({ data: { name, orgId } });
    const crumb = await customerOf(id, 'Crumb');
    const north = await customerOf(id, 'North');
    const foreign = await customerOf(other.id, 'Foreign');
    const send = async (content: string, customerId: string) =>
      post(content, 24, 'WAITING', {
        integrationId: (await createChannel({ customerId })).id,
      });
    await send('for Crumb', crumb.id);
    await send('for North', north.id);
    await post('for nobody', 24, 'WAITING');
    await other.post('of someone else', 24, 'WAITING', {
      integrationId: (await other.createChannel({ customerId: foreign.id })).id,
    });

    expect(await listed(id, { customer: crumb.id })).toEqual(['for Crumb']);
    expect(await listed(id, { customer: foreign.id })).toEqual([]);
    expect((await listed(id)).sort()).toEqual(['for Crumb', 'for North', 'for nobody']);
  });

  it('lists the asked drafts of this organization only, old ones first', async () => {
    const mine = await createOrganization();
    const other = await createOrganization();
    await mine.post('waiting', 24, 'WAITING');
    await mine.post('missed', -400, 'MISSED');
    const changes = await mine.post('changes', 48, 'CHANGES');
    await mine.post('approved', 24, 'APPROVED');
    await mine.post('never asked', 24);
    await mine.post('deleted', 24, 'WAITING', { deletedAt: new Date() });
    await other.post('of someone else', 24, 'WAITING');
    const { id } = await prisma.postApproval.findFirstOrThrow({
      where: { postId: changes.id },
    });
    for (const [note, hours] of [['old wish', 2], ['Saturday only?', 1]] as const) {
      await prisma.postApprovalEvent.create({
        data: {
          approvalId: id,
          type: 'CHANGES',
          note,
          version: 2,
          createdAt: new Date(Date.now() - hours * HOUR),
        } as any,
      });
    }

    const list = await repository.getPostsList(mine.id, {
      state: 'needs-client',
    } as any);

    expect(list.posts.map((post) => [post.content, post.approval])).toEqual([
      ['missed', { status: 'MISSED', version: 2, token: expect.any(String), note: null }],
      ['waiting', { status: 'WAITING', version: 2, token: expect.any(String), note: null }],
      ['changes', { status: 'CHANGES', version: 2, token: expect.any(String), note: 'Saturday only?' }],
    ]);
    expect(list.total).toBe(3);
  });
});
