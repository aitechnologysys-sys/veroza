/**
 * Influencer rows against a real Postgres (unique rules, account lookup).
 * Skipped unless DB_E2E_DATABASE_URL points at a throwaway database with the
 * schema pushed (CI does this).
 */
import { randomUUID } from 'crypto';
import { PrismaClient } from '@prisma/client';
import { InfluencerRepository } from '@gitroom/nestjs-libraries/database/prisma/influencers/influencer.repository';

const DATABASE_URL = process.env.DB_E2E_DATABASE_URL;
const describeDb = DATABASE_URL ? describe : describe.skip;

describeDb('InfluencerRepository (real Postgres)', () => {
  let prisma: PrismaClient;
  let repository: InfluencerRepository;
  const settings = { name: 'Lena Park', percent: 10, firstRewardAt: 5, rewardEvery: 10 };

  const clean = async () => {
    await prisma.influencerReward.deleteMany({});
    await prisma.influencerReferral.deleteMany({});
    await prisma.influencer.deleteMany({});
  };
  const influencer = (code = 'LENA') =>
    repository.create({ ...settings, code, organizationId: `org-${randomUUID()}` });

  /** A workspace with one person in it. */
  const workspace = async (
    email: string,
    role: 'SUPERADMIN' | 'USER' = 'SUPERADMIN',
    providerName: 'LOCAL' | 'GOOGLE' = 'LOCAL'
  ) => {
    const organization = await prisma.organization.create({ data: { name: `ws-${randomUUID()}` } });
    const user = await prisma.user.create({
      data: { email, providerName, providerId: randomUUID(), timezone: 0 },
    });
    await prisma.userOrganization.create({
      data: { userId: user.id, organizationId: organization.id, role },
    });
    return { organization, user };
  };

  beforeAll(() => {
    prisma = new PrismaClient({ datasources: { db: { url: DATABASE_URL } } });
    const wrap = { model: prisma } as any;
    repository = new InfluencerRepository(wrap, wrap, wrap, wrap, wrap);
  });
  beforeEach(clean);
  afterAll(async () => {
    await clean();
    await prisma.$disconnect();
  });

  it('keeps one referral per customer, even when two arrive together', async () => {
    const { id } = await influencer();
    const organizationId = `org-${randomUUID()}`;
    await Promise.all(
      ['a', 'b', 'c'].map((n) =>
        repository.addReferral({ influencerId: id, organizationId, stripeSubscriptionId: `sub_${n}_${organizationId}`, percent: 10 })
      )
    );
    await expect(prisma.influencerReferral.count({ where: { organizationId } })).resolves.toBe(1);
  });

  it('keeps one free month per step when the daily check runs twice at once', async () => {
    const { id } = await influencer();
    await Promise.all([repository.addRewards(id, 2), repository.addRewards(id, 3)]);
    const waiting = await repository.waitingRewards(id);
    expect(waiting.map((reward) => reward.step)).toEqual([1, 2, 3]);

    const givenAt = new Date('2027-01-01T00:00:00Z');
    await repository.markRewardGiven(waiting[0].id, { amount: 3920, currency: 'usd', stripeTransactionId: 'cbtxn_1', givenAt });

    await expect(repository.waitingRewards(id)).resolves.toHaveLength(2);
    await expect(repository.countGivenSince(id, givenAt)).resolves.toBe(1);
    await expect(repository.countGivenSince(id, new Date('2028-01-01T00:00:00Z'))).resolves.toBe(0);
  });

  it('stops listing a referral as open once it is counted or closed', async () => {
    const { id } = await influencer();
    for (const n of ['a', 'b', 'c']) {
      await repository.addReferral({ influencerId: id, organizationId: `org-${n}`, stripeSubscriptionId: `sub-${n}`, percent: 10 });
    }
    const [a, b, c] = await repository.openReferrals();
    const checkedAt = new Date('2027-03-01T00:00:00Z');
    await repository.updateReferral(a.id, { checkedAt, countedAt: checkedAt });
    await repository.updateReferral(b.id, { checkedAt, closedAt: checkedAt, closedReason: 'cancelled' });
    await repository.updateReferral(c.id, { checkedAt, firstPaidAt: undefined });
    await expect(repository.openReferrals()).resolves.toEqual([expect.objectContaining({ id: c.id, checkedAt })]);
  });

  it('refuses the same code twice', async () => {
    await influencer('LENA');
    await expect(influencer('LENA')).rejects.toMatchObject({ code: 'P2002' });
  });

  it('finds an influencer by code and by workspace, and saves changes', async () => {
    const created = await influencer();
    await expect(repository.findByCode('LENA')).resolves.toMatchObject({ id: created.id });
    await expect(repository.findByOrganization(created.organizationId)).resolves.toMatchObject({ id: created.id });
    await repository.update(created.id, { ...settings, percent: 15, disabledAt: null });
    await expect(repository.get(created.id)).resolves.toMatchObject({ percent: 15, referrals: [], rewards: [] });
    await expect(repository.list()).resolves.toHaveLength(1);
  });

  it('finds the workspaces someone owns by email in any case, also for Google sign-ups', async () => {
    const email = `lena-${randomUUID()}@example.com`;
    const local = await workspace(email);
    const google = await workspace(email, 'SUPERADMIN', 'GOOGLE');
    await workspace(`other-${randomUUID()}@example.com`);

    const found = await repository.ownedWorkspaces(email.toUpperCase());

    expect(found.map((w) => w.id).sort()).toEqual([local.organization.id, google.organization.id].sort());
  });

  it('never offers a workspace the person only joined', async () => {
    const email = `guest-${randomUUID()}@example.com`;
    const { organization, user } = await workspace(email, 'USER');
    await expect(repository.ownedWorkspaces(email)).resolves.toEqual([]);
    await expect(repository.isMember(organization.id, user.id)).resolves.toBe(true);
    await expect(repository.isMember(organization.id, 'someone-else')).resolves.toBe(false);
  });

  it('reads customer names with their plan', async () => {
    const { organization } = await workspace(`c-${randomUUID()}@example.com`);
    await expect(repository.organizationsWithPlan([organization.id])).resolves.toEqual([
      { id: organization.id, name: organization.name, subscription: null },
    ]);
  });
});
