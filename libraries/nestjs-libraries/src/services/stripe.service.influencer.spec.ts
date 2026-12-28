// Influencer codes in checkout, in the webhooks and on plan changes.
jest.mock('stripe', () =>
  jest.requireActual('./stripe.service.spec-helpers').stripeModuleMock()
);

import {
  ORG,
  makeStripeService,
  mockStripe,
  resetStripeMocks,
  stubCatalog,
  stubFoundingCoupons,
} from './stripe.service.spec-helpers';

beforeEach(resetStripeMocks);

describe('a customer with a 12-month discount', () => {
  const discount = {
    end: null,
    source: { coupon: { id: 'c_10', percent_off: 10, duration: 'repeating', duration_in_months: 12, metadata: {} } },
  };

  function discountedCustomer() {
    const ctx = makeStripeService();
    ctx.subscriptionService.getSubscription.mockResolvedValue({ id: 'row_1' });
    mockStripe.subscriptions.list.mockResolvedValue({
      data: [
        {
          id: 'sub_1',
          status: 'active',
          discounts: [discount],
          items: { data: [{ id: 'si_1', price: { unit_amount: 2900 } }] },
        },
      ],
    });
    return ctx;
  }

  it('keeps the discount on a plan change', async () => {
    const { service } = discountedCustomer();
    stubCatalog('PRO', 'YEARLY');

    await service.subscribe('ud', ORG.id, 'user_1', { billing: 'PRO', period: 'YEARLY' } as any, false);

    expect(mockStripe.subscriptions.update.mock.calls[0][1]).not.toHaveProperty('discounts');
  });

  it('previews a plan change without overriding the discount', async () => {
    const { service } = discountedCustomer();
    stubCatalog('PRO', 'MONTHLY');
    mockStripe.invoices.createPreview.mockResolvedValue({ amount_due: 1800 });

    await expect(service.prorate(ORG.id, { billing: 'PRO', period: 'MONTHLY' } as any)).resolves.toEqual({ price: 18 });
    expect(mockStripe.invoices.createPreview.mock.calls[0][0]).not.toHaveProperty('discounts');
  });

  it('is refused by the admin coupon tool, which would replace the discount', async () => {
    const { service, subscriptionService } = discountedCustomer();
    subscriptionService.getSubscriptionByOrganizationId.mockResolvedValue({
      subscriptionTier: 'STANDARD',
      period: 'MONTHLY',
      isLifetime: false,
    });
    mockStripe.invoices.createPreview.mockResolvedValue({ total: 2610 });

    const result = await service.applyCoupon(ORG.id, { type: 'percentage', value: 50, months: 1 });

    expect(result.applied).toBe(false);
    expect(mockStripe.subscriptions.update).not.toHaveBeenCalled();
  });
});

const LENA = { influencerId: 'inf_1', code: 'LENA', name: 'Lena Park', percent: 10 };
const withCode = (period: 'MONTHLY' | 'YEARLY', extra = {}) =>
  ({ billing: 'PRO', period, influencerCode: 'LENA', ...extra }) as any;

function invited({ seats = false } = {}) {
  const ctx = makeStripeService();
  ctx.influencers.checkCode.mockResolvedValue({ invite: LENA });
  ctx.foundingSeats.isEligible.mockResolvedValue(seats);
  mockStripe.coupons.retrieve.mockImplementation(async (id: string) => ({ id }));
  return ctx;
}
const session = () => mockStripe.checkout.sessions.create.mock.calls[0][0];

describe('checkout with an influencer code', () => {
  it.each(['MONTHLY', 'YEARLY'] as const)('keeps the founding price while seats are open and credits the influencer (%s)', async (period) => {
    stubFoundingCoupons(true);
    const { service } = invited({ seats: true });
    stubCatalog('PRO', period);

    const result = await service.embedded('ud', ORG.id, 'user_1', withCode(period), true);

    expect(session().discounts).toEqual([{ coupon: period === 'MONTHLY' ? 'founding_monthly' : 'founding_yearly' }]);
    expect(session().subscription_data.metadata).toMatchObject({ influencerId: 'inf_1', influencerPercent: 0 });
    expect(result).toMatchObject({ founding: { period }, invite: { code: 'LENA', name: 'Lena Park', percent: 0 } });
  });

  it.each(['MONTHLY', 'YEARLY'] as const)("gives the code's discount once the seats are gone (%s)", async (period) => {
    stubFoundingCoupons(true);
    const { service, influencers } = invited();
    stubCatalog('PRO', period);

    const result = await service.embedded('ud', ORG.id, 'user_1', withCode(period), true);

    expect(influencers.checkCode).toHaveBeenCalledWith('LENA', ORG.id, 'user_1');
    expect(session().discounts).toEqual([{ coupon: 'influencer_10_12m' }]);
    expect(mockStripe.coupons.create).not.toHaveBeenCalled();
    expect(session()).not.toHaveProperty('allow_promotion_codes');
    expect(session().subscription_data.metadata).toMatchObject({ influencerId: 'inf_1', influencerPercent: 10 });
    expect(mockStripe.promotionCodes.list).not.toHaveBeenCalled();
    expect(result).toEqual({ client_secret: 'cs_secret', invite: { code: 'LENA', name: 'Lena Park', percent: 10 } });
  });

  it('gives the discount when the founding offer was ended by removing its coupons', async () => {
    const { service } = invited({ seats: true });
    stubCatalog('PRO', 'MONTHLY');
    await service.embedded('ud', ORG.id, 'user_1', withCode('MONTHLY'), true);
    expect(session().discounts).toEqual([{ coupon: 'influencer_10_12m' }]);
  });

  it('asks to try again instead of giving 10% when the founding lookup failed', async () => {
    jest.spyOn(console, 'error').mockImplementation(() => undefined);
    const { service } = invited({ seats: true });
    mockStripe.coupons.list.mockReturnValue({ autoPagingToArray: jest.fn().mockRejectedValue(new Error('stripe down')) });
    stubCatalog('PRO', 'MONTHLY');

    const result = await service.embedded('ud', ORG.id, 'user_1', withCode('MONTHLY'), true);

    expect(result).toMatchObject({ inviteProblem: 'try_again' });
    expect(session().discounts).toBeUndefined();
    expect(session().subscription_data.metadata).not.toHaveProperty('influencerId');
  });

  it('opens the normal checkout with a reason when the code is not accepted', async () => {
    const { service, influencers } = invited();
    influencers.checkCode.mockResolvedValue({ problem: 'off' });
    stubCatalog('PRO', 'YEARLY');

    const result = await service.embedded('ud', ORG.id, 'user_1', withCode('YEARLY'), true);

    expect(session().allow_promotion_codes).toBe(false);
    expect(result).toEqual({ client_secret: 'cs_secret', inviteProblem: 'off' });
  });

  it('ignores influencer fields sent by the browser', async () => {
    const { service, influencers } = invited();
    influencers.checkCode.mockResolvedValue({ problem: 'unknown' });
    stubCatalog('PRO', 'MONTHLY');
    const forged = withCode('MONTHLY', { influencerId: 'inf_forged', influencerPercent: 90 });

    await service.embedded('ud', ORG.id, 'user_1', forged, true);
    await service.subscribe('ud', ORG.id, 'user_1', forged, true);

    for (const [params] of mockStripe.checkout.sessions.create.mock.calls) {
      expect(Object.keys(params.subscription_data.metadata).filter((key) => key.startsWith('influencer'))).toEqual([]);
    }
    expect(mockStripe.checkout.sessions.create).toHaveBeenCalledTimes(2);
  });

  it('leaves the stored influencer alone on a plan change', async () => {
    const { service, subscriptionService } = invited();
    subscriptionService.getSubscription.mockResolvedValue({ id: 'row_1' });
    mockStripe.subscriptions.list.mockResolvedValue({
      data: [{ id: 'sub_1', status: 'active', items: { data: [{ id: 'si_1', price: { unit_amount: 2900 } }] } }],
    });
    stubCatalog('PRO', 'MONTHLY');

    await service.subscribe('ud', ORG.id, 'user_1', withCode('MONTHLY', { influencerId: 'inf_forged' }), true);

    const { metadata } = mockStripe.subscriptions.update.mock.calls[0][1];
    expect(Object.keys(metadata).filter((key) => key.startsWith('influencer'))).toEqual([]);
  });
});

describe('the coupon behind a code', () => {
  const missing = () => mockStripe.coupons.retrieve.mockRejectedValue({ code: 'resource_missing' });
  const checkout = async (service: any) => {
    stubCatalog('PRO', 'MONTHLY');
    return service.embedded('ud', ORG.id, 'user_1', withCode('MONTHLY'), true);
  };

  it('is made on first use, for 12 months, without labels other offers look for', async () => {
    const { service } = invited();
    missing();
    await checkout(service);
    const params = mockStripe.coupons.create.mock.calls[0][0];
    expect(params).toMatchObject({ id: 'influencer_10_12m', percent_off: 10, duration: 'repeating', duration_in_months: 12 });
    expect(params.metadata).not.toHaveProperty('founding');
    expect(params.metadata).not.toHaveProperty('autoapply');
  });

  it('is reused when another customer made it at the same moment', async () => {
    const { service } = invited();
    missing();
    mockStripe.coupons.create.mockRejectedValueOnce({ code: 'resource_already_exists' });
    await expect(checkout(service)).resolves.toMatchObject({ invite: { percent: 10 } });
  });

  it('never blocks the checkout: any other error gives the normal price and asks to try again', async () => {
    jest.spyOn(console, 'error').mockImplementation(() => undefined);
    const { service, influencers } = invited();
    const expectNormalCheckout = async () =>
      expect(await checkout(service)).toEqual({ client_secret: 'cs_secret', inviteProblem: 'try_again' });

    mockStripe.coupons.retrieve.mockRejectedValue(new Error('stripe down'));
    await expectNormalCheckout();
    missing();
    mockStripe.coupons.create.mockRejectedValueOnce(new Error('no permission'));
    await expectNormalCheckout();
    influencers.checkCode.mockRejectedValue(new Error('table missing'));
    await expectNormalCheckout();
  });
});

describe('subscription created with an influencer', () => {
  const created = (overrides: Record<string, unknown> = {}) =>
    ({
      type: 'customer.subscription.created',
      id: 'evt_1',
      data: {
        object: {
          id: 'sub_1',
          customer: 'cus_1',
          status: 'active',
          created: 100,
          discounts: [],
          cancel_at: null,
          metadata: { uniqueId: 'u', billing: 'STANDARD', period: 'MONTHLY', influencerId: 'inf_1', influencerPercent: '10' },
          ...overrides,
        },
      },
    }) as any;

  it('stores who brought the customer', async () => {
    const { service, influencers } = makeStripeService();
    await service.createSubscription(created());
    expect(influencers.startReferral).toHaveBeenCalledWith({
      influencerId: 'inf_1', organizationId: ORG.id, stripeSubscriptionId: 'sub_1', percent: 10,
    });
  });

  it('still unlocks the plan when storing it fails', async () => {
    const { service, influencers, subscriptionService } = makeStripeService();
    influencers.startReferral.mockRejectedValue(new Error('db down'));
    jest.spyOn(console, 'error').mockImplementation(() => undefined);
    await service.createSubscription(created());
    expect(subscriptionService.createOrUpdateSubscription).toHaveBeenCalled();
  });

  it('stores nothing for a cancelled duplicate, a failed card or a customer without a code', async () => {
    const { service, influencers } = makeStripeService();
    await service.createSubscription(created({ status: 'incomplete' }));
    await service.createSubscription(created({ metadata: { uniqueId: 'u', billing: 'STANDARD', period: 'MONTHLY' } }));
    mockStripe.subscriptions.list.mockResolvedValue({ data: [{ id: 'sub_0', created: 50, status: 'active' }, { id: 'sub_1', created: 100, status: 'active' }] });
    jest.spyOn(console, 'log').mockImplementation(() => undefined);
    await service.createSubscription(created());
    expect(influencers.startReferral).not.toHaveBeenCalled();
  });

  it('reports the discounted trial value to the ad pixel', async () => {
    const { service } = makeStripeService();
    const track = jest.spyOn(service as any, 'trackSubscription').mockResolvedValue(undefined);
    await service.createSubscription(created({ status: 'trialing' }));
    expect((track.mock.calls[0][3] as any).value).toBeCloseTo(26.1);
  });
});

it('shows what was charged in the billing history after a free month', async () => {
  const { service } = makeStripeService();
  mockStripe.invoices.list.mockResolvedValue({
    data: [{ id: 'in_1', status: 'paid', total: 3920, amount_due: 0, period_end: 1, lines: { data: [] } }],
  });
  await expect(service.getInvoices(ORG.id)).resolves.toEqual([expect.objectContaining({ amount: 0, total: 3920, status: 'paid' })]);
});
