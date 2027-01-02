import { InfluencerService } from './influencer.service';
import { freeMonthsEarned } from './influencer.rules';

const NOW = new Date('2027-03-10T10:00:00Z');
const daysAgo = (days: number) => new Date(NOW.getTime() - days * 86_400_000);

const lena = (overrides: Record<string, unknown> = {}) => ({
  id: 'inf_1',
  organizationId: 'org_lena',
  name: 'Lena Park',
  code: 'LENA',
  percent: 10,
  firstRewardAt: 5,
  rewardEvery: 10,
  disabledAt: null,
  referrals: [] as any[],
  rewards: [] as any[],
  ...overrides,
});

const referral = (overrides: Record<string, unknown> = {}) => ({
  id: 'ref',
  organizationId: 'org_x',
  createdAt: daysAgo(1),
  checkedAt: null,
  firstPaidAt: null,
  countedAt: null,
  closedAt: null,
  closedReason: null,
  ...overrides,
});
const counted = (total: number) =>
  Array.from({ length: total }, () => referral({ firstPaidAt: daysAgo(40), countedAt: daysAgo(9) }));
const given = (total: number, givenAt = daysAgo(5)) =>
  Array.from({ length: total }, (_, i) => ({ step: i + 1, amount: 3920, currency: 'usd', givenAt }));

function make(row: any = lena()) {
  const repository = {
    findByCode: jest.fn(async (code: string) => (row && row.code === code ? row : null)),
    findByOrganization: jest.fn().mockResolvedValue(null),
    isMember: jest.fn().mockResolvedValue(false),
    ownedWorkspaces: jest.fn().mockResolvedValue([{ id: 'org_new', name: 'Tomas Studio' }]),
    organizationsWithPlan: jest.fn().mockResolvedValue([]),
    addReferral: jest.fn(),
    create: jest.fn().mockResolvedValue({ id: 'inf_new' }),
    update: jest.fn(),
    get: jest.fn().mockResolvedValue(row),
    list: jest.fn().mockResolvedValue(row ? [row] : []),
  };
  const seats = { hasEverSubscribed: jest.fn().mockResolvedValue(false) };
  return { service: new InfluencerService(repository as any, seats as any), repository, seats };
}

describe('free months by number of paying customers', () => {
  it.each([
    [4, 0],
    [5, 1],
    [14, 1],
    [15, 2],
    [25, 3],
    [35, 4],
  ])('%i customers earn %i', (customers, months) => {
    expect(freeMonthsEarned(customers, { firstRewardAt: 5, rewardEvery: 10 })).toBe(months);
  });
});

describe('checking a code at checkout', () => {
  it('accepts a code in any case, with spaces around it', async () => {
    const { service } = make();
    await expect(service.checkCode(' lena ', 'org_1', 'user_1')).resolves.toEqual({
      invite: { influencerId: 'inf_1', code: 'LENA', name: 'Lena Park', percent: 10 },
    });
  });

  it.each([['', 'blank'], ['X'.repeat(600), 'too long'], [undefined, 'missing'], [{ a: 1 }, 'not text']])(
    'does not look up %p',
    async (code) => {
      const { service, repository } = make();
      await expect(service.checkCode(code, 'org_1', 'user_1')).resolves.toEqual({ problem: 'unknown' });
      expect(repository.findByCode).not.toHaveBeenCalled();
    }
  );

  it('refuses a code nobody has', async () => {
    await expect(make().service.checkCode('NOBODY', 'org_1', 'user_1')).resolves.toEqual({ problem: 'unknown' });
  });

  it('refuses a code that was switched off', async () => {
    const { service } = make(lena({ disabledAt: daysAgo(1) }));
    await expect(service.checkCode('LENA', 'org_1', 'user_1')).resolves.toEqual({ problem: 'off' });
  });

  it("refuses the influencer's own workspace, and other workspaces of its members", async () => {
    const { service, repository } = make();
    await expect(service.checkCode('LENA', 'org_lena', 'user_1')).resolves.toEqual({ problem: 'own' });
    repository.isMember.mockResolvedValue(true);
    await expect(service.checkCode('LENA', 'org_other', 'user_lena')).resolves.toEqual({ problem: 'own' });
    expect(repository.isMember).toHaveBeenLastCalledWith('org_lena', 'user_lena');
  });

  it('refuses a customer who subscribed before', async () => {
    const { service, seats } = make();
    seats.hasEverSubscribed.mockResolvedValue(true);
    await expect(service.checkCode('LENA', 'org_1', 'user_1')).resolves.toEqual({ problem: 'returning' });
  });
});

describe('adding an influencer', () => {
  const body = { email: ' tomas@example.com ', name: ' Tomás ', code: 'tomas', percent: 10, firstRewardAt: 5, rewardEvery: 10 };

  it('uses the workspace the person owns', async () => {
    const { service, repository } = make();
    await expect(service.create(body)).resolves.toEqual({ saved: true, id: 'inf_new' });
    expect(repository.ownedWorkspaces).toHaveBeenCalledWith('tomas@example.com');
    expect(repository.create).toHaveBeenCalledWith({
      organizationId: 'org_new',
      code: 'TOMAS',
      name: 'Tomás',
      percent: 10,
      firstRewardAt: 5,
      rewardEvery: 10,
    });
  });

  it('asks which workspace when they own several, then uses the chosen one', async () => {
    const { service, repository } = make();
    const workspaces = [{ id: 'org_a', name: 'A' }, { id: 'org_b', name: 'B' }];
    repository.ownedWorkspaces.mockResolvedValue(workspaces);
    await expect(service.create(body)).resolves.toEqual({ saved: false, reason: 'choose_workspace', workspaces });
    await expect(service.create({ ...body, organizationId: 'org_b' })).resolves.toMatchObject({ saved: true });
    expect(repository.create.mock.calls[0][0].organizationId).toBe('org_b');
  });

  it("refuses a workspace that isn't theirs", async () => {
    const { service, repository } = make();
    await expect(service.create({ ...body, organizationId: 'org_someone' })).resolves.toEqual({ saved: false, reason: 'no_account' });
    expect(repository.create).not.toHaveBeenCalled();
  });

  it('explains every other reason it cannot save', async () => {
    const { service, repository } = make();
    await expect(service.create({ ...body, code: 'a!' })).resolves.toEqual({ saved: false, reason: 'invalid_code' });
    await expect(service.create({ ...body, code: 'lena' })).resolves.toEqual({ saved: false, reason: 'code_taken', takenBy: 'Lena Park' });
    repository.findByOrganization.mockResolvedValue(lena());
    await expect(service.create(body)).resolves.toEqual({ saved: false, reason: 'already_influencer' });
    repository.ownedWorkspaces.mockResolvedValue([]);
    await expect(service.create(body)).resolves.toEqual({ saved: false, reason: 'no_account' });
  });
});

describe('changing an influencer', () => {
  const settings = { name: 'Lena Park', percent: 15, firstRewardAt: 5, rewardEvery: 10, active: true };

  it('saves a new percent', async () => {
    const { service, repository } = make();
    await expect(service.update('inf_1', settings)).resolves.toEqual({ saved: true, id: 'inf_1' });
    expect(repository.update).toHaveBeenCalledWith('inf_1', expect.objectContaining({ percent: 15, disabledAt: null }));
  });

  it('switches a code off, and keeps the first date when saved again', async () => {
    const { service, repository } = make();
    await service.update('inf_1', { ...settings, active: false }, NOW);
    expect(repository.update.mock.calls[0][1].disabledAt).toEqual(NOW);

    const off = make(lena({ disabledAt: daysAgo(3) }));
    await off.service.update('inf_1', { ...settings, active: false }, NOW);
    expect(off.repository.update.mock.calls[0][1].disabledAt).toEqual(daysAgo(3));
  });

  it('pays nothing extra when the first reward drops from 5 to 3 after it was given', async () => {
    const { service } = make(lena({ referrals: counted(6), rewards: given(1) }));
    await expect(service.update('inf_1', { ...settings, firstRewardAt: 3 })).resolves.toMatchObject({ saved: true });
  });

  it('asks before new numbers make free months due at once', async () => {
    const { service, repository } = make(lena({ referrals: counted(15), rewards: given(2) }));
    const lower = { ...settings, firstRewardAt: 3, rewardEvery: 2 };
    await expect(service.update('inf_1', lower)).resolves.toEqual({ saved: false, reason: 'confirm_free_months', freeMonths: 5 });
    expect(repository.update).not.toHaveBeenCalled();
    await expect(service.update('inf_1', { ...lower, confirmed: true })).resolves.toMatchObject({ saved: true });
  });

  it('says when the influencer is gone', async () => {
    await expect(make(null).service.update('nope', settings)).resolves.toEqual({ saved: false, reason: 'not_found' });
  });
});

describe('what the admin sees', () => {
  it('counts customers by stage and says how far the next free month is', async () => {
    const { service } = make(
      lena({
        referrals: [
          ...counted(7),
          referral({ firstPaidAt: daysAgo(10) }),
          referral(),
          referral({ closedAt: daysAgo(1), closedReason: 'cancelled' }),
        ],
        rewards: given(1),
      })
    );
    const { influencers, lateChecks } = await service.list(NOW);
    expect(influencers[0]).toMatchObject({
      counted: 7, waiting: 1, trial: 1, freeMonths: 1, freeMonthsWaiting: 0, toNextFreeMonth: 8, active: true, yearLimitReached: false,
    });
    expect(lateChecks).toBe(0);
  });

  it('warns when an open referral was not checked for 48 hours, but not for finished ones', async () => {
    const { service } = make(
      lena({ referrals: [referral({ checkedAt: daysAgo(3) }), referral({ createdAt: daysAgo(4) }), ...counted(1)] })
    );
    await expect(service.list(NOW)).resolves.toMatchObject({ lateChecks: 2, lateSince: daysAgo(4).toISOString() });
  });

  it('marks the year limit at 12 free months, counting only this year', async () => {
    const full = make(lena({ referrals: counted(115), rewards: given(12) }));
    expect((await full.service.list(NOW)).influencers[0].yearLimitReached).toBe(true);
    const lastYear = make(lena({ referrals: counted(115), rewards: given(12, new Date('2026-12-31T23:59:59Z')) }));
    expect((await lastYear.service.list(NOW)).influencers[0].yearLimitReached).toBe(false);
  });

  it('shows each customer with their plan and the date they count', async () => {
    const { service, repository } = make(
      lena({ referrals: [referral({ firstPaidAt: new Date('2027-03-01T00:00:00Z') }), referral({ id: 'gone', organizationId: 'org_gone' })], rewards: given(1) })
    );
    repository.organizationsWithPlan.mockResolvedValue([
      { id: 'org_x', name: 'Fern & Fig', subscription: { subscriptionTier: 'PRO', period: 'YEARLY' } },
    ]);
    const result = await service.get('inf_1', NOW);
    expect(result!.customers).toEqual([
      expect.objectContaining({ name: 'Fern & Fig', tier: 'PRO', period: 'YEARLY', status: 'waiting', countsOn: '2027-03-31T00:00:00.000Z' }),
      expect.objectContaining({ name: null, tier: null, status: 'trial', countsOn: null }),
    ]);
    expect(result!.rewards).toEqual([expect.objectContaining({ step: 1, amount: 3920 })]);
  });

  it('returns nothing for an unknown influencer', async () => {
    await expect(make(null).service.get('nope')).resolves.toBeNull();
  });
});

it('stores a referral as given', async () => {
  const { service, repository } = make();
  const row = { influencerId: 'inf_1', organizationId: 'org_1', stripeSubscriptionId: 'sub_1', percent: 0 };
  await service.startReferral(row);
  expect(repository.addReferral).toHaveBeenCalledWith(row);
});
