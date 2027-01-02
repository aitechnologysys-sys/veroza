import { InfluencerRewardService } from './influencer.reward.service';

const NOW = new Date('2027-03-31T10:00:00Z');
const daysAgo = (days: number) => new Date(NOW.getTime() - days * 86_400_000);

const ORIGINAL = { enabled: process.env.BILLING_ENABLED, provider: process.env.BILLING_PROVIDER };
beforeEach(() => {
  process.env.BILLING_ENABLED = 'true';
  delete process.env.BILLING_PROVIDER;
  jest.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterAll(() => {
  if (ORIGINAL.enabled === undefined) delete process.env.BILLING_ENABLED;
  else process.env.BILLING_ENABLED = ORIGINAL.enabled;
  if (ORIGINAL.provider === undefined) delete process.env.BILLING_PROVIDER;
  else process.env.BILLING_PROVIDER = ORIGINAL.provider;
});

const paidFor = (days: number, overrides: Record<string, unknown> = {}) => ({
  active: true,
  ended: false,
  unpaid: false,
  yearly: false,
  cancelledAt: null,
  firstPayment: { invoiceId: 'in_1', paidAt: daysAgo(days) },
  ...overrides,
});
const openReferral = (id = 'ref_1') => ({ id, stripeSubscriptionId: `sub_${id}`, createdAt: daysAgo(100) });
const influencer = (counted: number, rewards = 0, overrides: Record<string, unknown> = {}) => ({
  id: 'inf_1',
  organizationId: 'org_lena',
  firstRewardAt: 5,
  rewardEvery: 10,
  disabledAt: null,
  referrals: Array.from({ length: counted }, () => ({ countedAt: daysAgo(1) })),
  rewards: Array.from({ length: rewards }, () => ({})),
  ...overrides,
});
const waitingRewards = (total: number) => Array.from({ length: total }, (_, i) => ({ id: `rew_${i + 1}`, step: i + 1 }));

function make() {
  const repository = {
    openReferrals: jest.fn().mockResolvedValue([]),
    list: jest.fn().mockResolvedValue([]),
    addReferral: jest.fn(),
    updateReferral: jest.fn(),
    addRewards: jest.fn(),
    waitingRewards: jest.fn().mockResolvedValue([]),
    countGivenSince: jest.fn().mockResolvedValue(0),
    markRewardGiven: jest.fn(),
  };
  const stripe = {
    recentInfluencerSubscriptions: jest.fn().mockResolvedValue([]),
    getReferredSubscription: jest.fn(),
    isInvoicePaymentKept: jest.fn().mockResolvedValue(true),
    creditFreeMonth: jest.fn().mockResolvedValue({ amount: 3920, currency: 'usd', stripeTransactionId: 'cbtxn_1' }),
  };
  const organizations = {
    getOrgById: jest.fn().mockResolvedValue({ id: 'org_lena', paymentId: 'cus_lena' }),
    getOrgByCustomerId: jest.fn().mockResolvedValue({ id: 'org_customer' }),
  };
  const service = new InfluencerRewardService(repository as any, stripe as any, organizations as any);
  return { service, repository, stripe, organizations };
}

describe('checking a referral', () => {
  async function check(state: Record<string, unknown>, kept = true, signedUp = 100) {
    const ctx = make();
    ctx.repository.openReferrals.mockResolvedValue([{ ...openReferral(), createdAt: daysAgo(signedUp) }]);
    ctx.stripe.getReferredSubscription.mockResolvedValue(state);
    ctx.stripe.isInvoicePaymentKept.mockResolvedValue(kept);
    const result = await ctx.service.runDailyCheck(NOW);
    return { saved: ctx.repository.updateReferral.mock.calls[0][1], result, ...ctx };
  }

  it('only notes the check while the customer is in trial', async () => {
    const { saved } = await check(paidFor(0, { firstPayment: null }));
    expect(saved).toEqual({ checkedAt: NOW, firstPaidAt: undefined });
  });

  it('waits on day 29 and counts on day 30', async () => {
    expect((await check(paidFor(29))).saved).toEqual({ checkedAt: NOW, firstPaidAt: daysAgo(29) });
    const { saved, result } = await check(paidFor(30));
    expect(saved).toEqual({ checkedAt: NOW, firstPaidAt: daysAgo(30), countedAt: NOW });
    expect(result).toMatchObject({ checked: 1, counted: 1, failed: 0 });
  });

  it('does not count a monthly customer who cancelled within 30 days', async () => {
    const { saved } = await check(paidFor(30, { cancelledAt: daysAgo(12) }));
    expect(saved).toMatchObject({ closedAt: NOW, closedReason: 'cancelled' });
    expect(saved.countedAt).toBeUndefined();
  });

  it('counts a monthly customer who cancelled after their 30 days, before this check ran', async () => {
    expect((await check(paidFor(31, { cancelledAt: daysAgo(0.5) }))).saved.countedAt).toEqual(NOW);
  });

  it('counts a yearly customer who turned off renewal', async () => {
    expect((await check(paidFor(30, { yearly: true, cancelledAt: daysAgo(20) }))).saved.countedAt).toEqual(NOW);
  });

  it.each([5, 40])('closes a subscription that ended before it was counted (%i days after paying)', async (days) => {
    expect((await check(paidFor(days, { active: false, ended: true }))).saved).toMatchObject({ closedReason: 'cancelled' });
  });

  it('looks again tomorrow while a renewal payment is failing', async () => {
    const { saved } = await check(paidFor(31, { active: false }));
    expect(saved.countedAt).toBeUndefined();
    expect(saved.closedAt).toBeUndefined();
  });

  const unpaid = { active: false, unpaid: true };
  const neverPaid = { active: false, firstPayment: null as null };

  it.each([
    ['119 days after the first payment', paidFor(119, unpaid), 126, undefined],
    ['120 days after the first payment', paidFor(120, unpaid), 127, 'unpaid'],
    ['119 days after signing up, never paid', paidFor(0, { ...neverPaid, unpaid: true }), 119, undefined],
    ['120 days after signing up, never paid', paidFor(0, { ...neverPaid, unpaid: true }), 120, 'unpaid'],
  ])('gives an unpaid subscription 120 days to recover: %s', async (_name, state, signedUp, reason) => {
    const { saved } = await check(state, true, signedUp);
    expect(saved.closedReason).toBe(reason);
    expect(saved.closedAt).toEqual(reason && NOW);
    expect(saved.countedAt).toBeUndefined();
  });

  it('counts a customer whose unpaid subscription became active again', async () => {
    expect((await check(paidFor(110), true, 117)).saved).toMatchObject({ countedAt: NOW });
  });

  it.each([
    ['renewal', paidFor(300, { active: false })],
    ['first payment', paidFor(0, neverPaid)],
  ])('never closes a subscription that is only past due on its %s', async (_name, state) => {
    const { saved } = await check(state, true, 307);
    expect(saved.closedAt).toBeUndefined();
    expect(saved.countedAt).toBeUndefined();
  });

  it('does not count a payment that was refunded or disputed', async () => {
    const { saved, stripe } = await check(paidFor(30), false);
    expect(stripe.isInvoicePaymentKept).toHaveBeenCalledWith('in_1');
    expect(saved).toMatchObject({ closedReason: 'refunded' });
  });

  it('goes on with the others when one fails', async () => {
    const { service, repository, stripe } = make();
    repository.openReferrals.mockResolvedValue([openReferral('a'), openReferral('b')]);
    stripe.getReferredSubscription.mockRejectedValueOnce(new Error('stripe down')).mockResolvedValueOnce(paidFor(30));
    await expect(service.runDailyCheck(NOW)).resolves.toMatchObject({ checked: 2, counted: 1, failed: 1 });
    expect(repository.updateReferral).toHaveBeenCalledTimes(1);
  });
});

describe('referrals the webhook missed', () => {
  it('are added from Stripe', async () => {
    const { service, repository, stripe } = make();
    stripe.recentInfluencerSubscriptions.mockResolvedValue([
      { customer: 'cus_1', influencerId: 'inf_1', stripeSubscriptionId: 'sub_1', percent: 10 },
    ]);
    await service.runDailyCheck(NOW);
    expect(repository.addReferral).toHaveBeenCalledWith({
      influencerId: 'inf_1', stripeSubscriptionId: 'sub_1', percent: 10, organizationId: 'org_customer',
    });
  });

  it('are still added when one before them fails', async () => {
    const { service, repository, stripe } = make();
    stripe.recentInfluencerSubscriptions.mockResolvedValue([
      { customer: 'cus_1', stripeSubscriptionId: 'sub_1' },
      { customer: 'cus_2', stripeSubscriptionId: 'sub_2' },
    ]);
    repository.addReferral.mockRejectedValueOnce(new Error('influencer gone'));
    await expect(service.runDailyCheck(NOW)).resolves.toMatchObject({ failed: 1 });
    expect(repository.addReferral).toHaveBeenCalledTimes(2);
  });

  it('are skipped when the customer is not one of ours', async () => {
    const { service, repository, stripe, organizations } = make();
    organizations.getOrgByCustomerId.mockResolvedValue(null);
    stripe.recentInfluencerSubscriptions.mockResolvedValue([{ customer: 'cus_x' }]);
    await service.runDailyCheck(NOW);
    expect(repository.addReferral).not.toHaveBeenCalled();
  });
});

describe('giving free months', () => {
  it.each([[5, 0, 1], [15, 1, 2], [25, 2, 3]])('at %i customers with %i given, adds up to number %i', async (counted, rewards, step) => {
    const { service, repository } = make();
    repository.list.mockResolvedValue([influencer(counted, rewards)]);
    await service.runDailyCheck(NOW);
    expect(repository.addRewards).toHaveBeenCalledWith('inf_1', step);
  });

  it.each([[4, 0], [6, 1], [14, 1]])('adds none at %i customers with %i given', async (counted, rewards) => {
    const { service, repository } = make();
    repository.list.mockResolvedValue([influencer(counted, rewards)]);
    await service.runDailyCheck(NOW);
    expect(repository.addRewards).not.toHaveBeenCalled();
  });

  it('adds none extra when the numbers were lowered after the first was given', async () => {
    const { service, repository } = make();
    repository.list.mockResolvedValue([influencer(6, 1, { firstRewardAt: 3 })]);
    await service.runDailyCheck(NOW);
    expect(repository.addRewards).not.toHaveBeenCalled();
  });

  it('adds every step now due when "every" was lowered', async () => {
    const { service, repository } = make();
    repository.list.mockResolvedValue([influencer(25, 1, { rewardEvery: 5 })]);
    await service.runDailyCheck(NOW);
    expect(repository.addRewards).toHaveBeenCalledWith('inf_1', 5);
  });

  it('credits the influencer and saves what was given, also when their code is off', async () => {
    const { service, repository, stripe } = make();
    repository.list.mockResolvedValue([influencer(5, 0, { disabledAt: daysAgo(3) })]);
    repository.waitingRewards.mockResolvedValue(waitingRewards(1));
    await expect(service.runDailyCheck(NOW)).resolves.toMatchObject({ freeMonths: 1 });
    expect(stripe.creditFreeMonth).toHaveBeenCalledWith('cus_lena', 'rew_1');
    expect(repository.markRewardGiven).toHaveBeenCalledWith('rew_1', {
      amount: 3920, currency: 'usd', stripeTransactionId: 'cbtxn_1', givenAt: NOW,
    });
  });

  it('keeps the free month waiting while the influencer is not paying', async () => {
    const { service, repository, stripe } = make();
    repository.list.mockResolvedValue([influencer(15, 2)]);
    repository.waitingRewards.mockResolvedValue(waitingRewards(2));
    stripe.creditFreeMonth.mockResolvedValue(null);
    await expect(service.runDailyCheck(NOW)).resolves.toMatchObject({ freeMonths: 0, failed: 0 });
    expect(stripe.creditFreeMonth).toHaveBeenCalledTimes(1);
    expect(repository.markRewardGiven).not.toHaveBeenCalled();
  });

  it('gives at most 12 a year and carries the rest over to January', async () => {
    const { service, repository, stripe } = make();
    repository.list.mockResolvedValue([influencer(135, 14)]);
    repository.waitingRewards.mockResolvedValue(waitingRewards(3));
    repository.countGivenSince.mockResolvedValue(11);
    await expect(service.runDailyCheck(NOW)).resolves.toMatchObject({ freeMonths: 1 });

    stripe.creditFreeMonth.mockClear();
    repository.countGivenSince.mockResolvedValue(12);
    await expect(service.runDailyCheck(NOW)).resolves.toMatchObject({ freeMonths: 0 });
    expect(stripe.creditFreeMonth).not.toHaveBeenCalled();

    repository.countGivenSince.mockResolvedValue(0);
    const january = new Date('2028-01-01T10:00:00Z');
    await expect(service.runDailyCheck(january)).resolves.toMatchObject({ freeMonths: 3 });
    expect(repository.countGivenSince).toHaveBeenLastCalledWith('inf_1', new Date('2028-01-01T00:00:00Z'));
  });
});

it.each([
  ['billing is off', () => { process.env.BILLING_ENABLED = 'false'; }],
  ['the provider is not Stripe', () => { process.env.BILLING_PROVIDER = 'polar'; }],
])('does nothing when %s', async (_name, arrange) => {
  arrange();
  const { service, repository, stripe } = make();
  await service.runDailyCheck(NOW);
  expect(repository.openReferrals).not.toHaveBeenCalled();
  expect(stripe.recentInfluencerSubscriptions).not.toHaveBeenCalled();
});
