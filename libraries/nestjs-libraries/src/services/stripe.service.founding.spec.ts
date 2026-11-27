// The founding offer in checkout and in the subscription webhooks.
jest.mock('stripe', () =>
  jest.requireActual('./stripe.service.spec-helpers').stripeModuleMock()
);

import {
  ORG,
  makeStripeService,
  mockStripe,
  resetStripeMocks,
  stubCatalog,
  stubCoupons,
  stubFoundingCoupons,
} from './stripe.service.spec-helpers';

beforeEach(() => {
  resetStripeMocks();
  stubFoundingCoupons(true);
});

const monthly = { billing: 'STANDARD', period: 'MONTHLY' } as any;
const yearly = { billing: 'STANDARD', period: 'YEARLY' } as any;

describe('embedded checkout with the founding offer', () => {
  it.each([
    [monthly, 'founding_monthly', 20],
    [yearly, 'founding_yearly', 45],
  ])('attaches the %o founding coupon and never allows promo codes with it', async (body, couponId, percent) => {
    const { service } = makeStripeService();
    stubCatalog('STANDARD', body.period);

    const result = await service.embedded('ud', ORG.id, 'user_1', body, true);

    const params = mockStripe.checkout.sessions.create.mock.calls[0][0];
    expect(params.discounts).toEqual([{ coupon: couponId }]);
    expect(params).not.toHaveProperty('allow_promotion_codes');
    expect(params).not.toHaveProperty('expires_at');
    expect(result).toEqual({ client_secret: 'cs_secret', founding: { percent, period: body.period } });
  });

  it('takes no seat when the paywall opens a session', async () => {
    const { service, foundingSeats } = makeStripeService();
    stubCatalog('STANDARD', 'MONTHLY');

    await service.embedded('ud', ORG.id, 'user_1', monthly, true);

    expect(foundingSeats.reserve).not.toHaveBeenCalled();
  });

  it('skips the auto-apply promo code lookup when the founding coupon applies', async () => {
    const { service } = makeStripeService();
    stubCatalog('STANDARD', 'MONTHLY');

    await service.embedded('ud', ORG.id, 'user_1', monthly, true);

    expect(mockStripe.promotionCodes.list).not.toHaveBeenCalled();
  });

  it('gives an ineligible org the regular checkout', async () => {
    const { service, foundingSeats } = makeStripeService();
    foundingSeats.isEligible.mockResolvedValue(false);
    stubCatalog('STANDARD', 'MONTHLY');

    const result = await service.embedded('ud', ORG.id, 'user_1', monthly, true);

    const params = mockStripe.checkout.sessions.create.mock.calls[0][0];
    expect(params.discounts).toBeUndefined();
    expect(params.allow_promotion_codes).toBe(true);
    expect(result).not.toHaveProperty('founding');
  });

  it('gives the regular checkout when the coupon for that period is missing in Stripe', async () => {
    const { service } = makeStripeService();
    stubCoupons([{ id: 'founding_monthly', valid: true, percent_off: 20, metadata: { founding: 'true', period: 'MONTHLY' } }]);
    stubCatalog('STANDARD', 'YEARLY');

    const result = await service.embedded('ud', ORG.id, 'user_1', yearly, false);

    expect(mockStripe.checkout.sessions.create.mock.calls[0][0].discounts).toBeUndefined();
    expect(result).not.toHaveProperty('founding');
  });

  it('ignores coupons that are no longer valid', async () => {
    const { service } = makeStripeService();
    stubCoupons([{ id: 'founding_monthly', valid: false, percent_off: 20, metadata: { founding: 'true', period: 'MONTHLY' } }]);

    await expect(service.getFoundingCoupons()).resolves.toEqual({});
  });

  it('looks the coupons up once and reuses them', async () => {
    const { service } = makeStripeService();

    await service.getFoundingCoupons();
    await service.getFoundingCoupons();

    expect(mockStripe.coupons.list).toHaveBeenCalledTimes(1);
  });

  describe('when Stripe fails', () => {
    const down = () =>
      mockStripe.coupons.list.mockReturnValueOnce({
        autoPagingToArray: jest.fn().mockRejectedValue(new Error('stripe down')),
      });
    let now: jest.SpyInstance;

    beforeEach(() => {
      jest.spyOn(console, 'error').mockImplementation(() => undefined);
      now = jest.spyOn(Date, 'now').mockReturnValue(1_000_000_000);
    });
    afterEach(() => now.mockRestore());

    it('keeps offering the coupons it saw last', async () => {
      const { service } = makeStripeService();
      await service.getFoundingCoupons();

      now.mockReturnValue(1_000_000_000 + 6 * 60_000);
      down();

      await expect(service.getFoundingCoupons()).resolves.toHaveProperty('MONTHLY');
    });

    it('asks Stripe again only after 30 seconds', async () => {
      const { service } = makeStripeService();
      down();

      await expect(service.getFoundingCoupons()).resolves.toEqual({});
      now.mockReturnValue(1_000_000_000 + 29_000);
      await expect(service.getFoundingCoupons()).resolves.toEqual({});
      expect(mockStripe.coupons.list).toHaveBeenCalledTimes(1);

      now.mockReturnValue(1_000_000_000 + 31_000);
      await expect(service.getFoundingCoupons()).resolves.toHaveProperty('MONTHLY');
    });
  });
});

describe('hosted checkout with the founding offer', () => {
  it('reserves the seat and gives the session a 31-minute life', async () => {
    const { service, foundingSeats } = makeStripeService();
    stubCatalog('STANDARD', 'YEARLY');
    const before = Math.floor(Date.now() / 1000);

    await service.subscribe('ud', ORG.id, 'user_1', yearly, false);

    expect(foundingSeats.reserve).toHaveBeenCalledWith(ORG.id);
    const params = mockStripe.checkout.sessions.create.mock.calls[0][0];
    expect(params.discounts).toEqual([{ coupon: 'founding_yearly' }]);
    expect(params).not.toHaveProperty('allow_promotion_codes');
    expect(params.expires_at).toBeGreaterThanOrEqual(before + 30 * 60);
    expect(params.expires_at).toBeLessThanOrEqual(before + 32 * 60);
  });

  it('falls back to the regular checkout when the last seat was just taken', async () => {
    const { service, foundingSeats } = makeStripeService();
    foundingSeats.reserve.mockResolvedValue('full');
    stubCatalog('STANDARD', 'MONTHLY');

    await service.subscribe('ud', ORG.id, 'user_1', monthly, true);

    const params = mockStripe.checkout.sessions.create.mock.calls[0][0];
    expect(params.discounts).toBeUndefined();
    expect(params.expires_at).toBeUndefined();
    expect(params.allow_promotion_codes).toBe(true);
  });

  it('reserves nothing for an ineligible org', async () => {
    const { service, foundingSeats } = makeStripeService();
    foundingSeats.isEligible.mockResolvedValue(false);
    stubCatalog('STANDARD', 'MONTHLY');

    await service.subscribe('ud', ORG.id, 'user_1', monthly, true);

    expect(foundingSeats.reserve).not.toHaveBeenCalled();
  });
});

const foundingDiscount = { source: { coupon: { id: 'founding_monthly', metadata: { founding: 'true', period: 'MONTHLY' } } } };
const otherDiscount = { source: { coupon: { id: 'other', metadata: {} } } };

const created = (overrides: Record<string, unknown> = {}) =>
  ({
    type: 'customer.subscription.created',
    id: 'evt_created',
    data: {
      object: {
        id: 'sub_1',
        customer: 'cus_1',
        status: 'active',
        created: 100,
        discounts: ['di_1'],
        cancel_at: null,
        metadata: { uniqueId: 'u', billing: 'STANDARD', period: 'MONTHLY' },
        ...overrides,
      },
    },
  }) as any;

const paid = (amount: number) =>
  ({
    data: {
      object: {
        id: 'in_1',
        amount_paid: amount,
        currency: 'usd',
        billing_reason: amount ? 'subscription_cycle' : 'subscription_create',
        parent: { subscription_details: { subscription: 'sub_1' } },
      },
    },
  }) as any;

describe('subscription created → seat held', () => {
  it('holds the seat when the subscription carries the founding coupon, trusting the coupon', async () => {
    const { service, foundingSeats } = makeStripeService();
    foundingSeats.isEligible.mockResolvedValue(false);
    mockStripe.subscriptions.retrieve.mockResolvedValue({ id: 'sub_1', discounts: [foundingDiscount] });

    await service.createSubscription(created());

    expect(mockStripe.subscriptions.retrieve).toHaveBeenCalledWith('sub_1', { expand: ['discounts.source.coupon'] });
    expect(foundingSeats.hold).toHaveBeenCalledWith(ORG.id, 'sub_1');
  });

  it('holds nothing (and makes no Stripe call) for a subscription without discounts', async () => {
    const { service, foundingSeats } = makeStripeService();

    await service.createSubscription(created({ discounts: [] }));

    expect(mockStripe.subscriptions.retrieve).not.toHaveBeenCalled();
    expect(foundingSeats.hold).not.toHaveBeenCalled();
  });

  it('holds nothing for a subscription with another coupon', async () => {
    const { service, foundingSeats } = makeStripeService();
    mockStripe.subscriptions.retrieve.mockResolvedValue({ id: 'sub_1', discounts: [otherDiscount] });

    await service.createSubscription(created());

    expect(foundingSeats.hold).not.toHaveBeenCalled();
  });

  it('holds nothing for a duplicate subscription (it gets cancelled)', async () => {
    const { service, foundingSeats } = makeStripeService();
    mockStripe.subscriptions.list.mockResolvedValue({
      data: [
        { id: 'sub_first', status: 'active', created: 50 },
        { id: 'sub_1', status: 'active', created: 100 },
      ],
    });

    await service.createSubscription(created());

    expect(mockStripe.subscriptions.cancel).toHaveBeenCalledWith('sub_1');
    expect(foundingSeats.hold).not.toHaveBeenCalled();
  });

  it('holds nothing when the card check fails', async () => {
    const { service, foundingSeats } = makeStripeService();

    await service.createSubscription(created({ status: 'incomplete' }));

    expect(foundingSeats.hold).not.toHaveBeenCalled();
  });

  it('still creates the subscription when holding the seat fails', async () => {
    const { service, foundingSeats, subscriptionService } = makeStripeService();
    mockStripe.subscriptions.retrieve.mockResolvedValue({ id: 'sub_1', discounts: [foundingDiscount] });
    foundingSeats.hold.mockRejectedValue(new Error('db down'));
    jest.spyOn(console, 'error').mockImplementation(() => undefined);

    await service.createSubscription(created());

    expect(subscriptionService.createOrUpdateSubscription).toHaveBeenCalled();
  });
});

describe('invoice paid → seat confirmed', () => {
  beforeEach(() => {
    mockStripe.subscriptions.retrieve.mockResolvedValue({
      id: 'sub_1',
      customer: 'cus_1',
      status: 'active',
      metadata: {},
      discounts: [foundingDiscount],
    });
  });

  it('confirms the seat on a real payment, reading the coupon from the same retrieve', async () => {
    const { service, foundingSeats } = makeStripeService();

    await service.paymentSucceeded(paid(2320));

    // The first retrieve is the one paymentSucceeded always made; the second
    // belongs to the conversion tracking that already ran before this feature.
    expect(mockStripe.subscriptions.retrieve.mock.calls[0]).toEqual(['sub_1', { expand: ['discounts.source.coupon'] }]);
    expect(foundingSeats.confirm).toHaveBeenCalledWith(ORG.id, 'sub_1');
  });

  it("does not let a cancelled duplicate's payment take the org's seat", async () => {
    const { service, foundingSeats } = makeStripeService();
    mockStripe.subscriptions.retrieve.mockResolvedValue({
      id: 'sub_1',
      customer: 'cus_1',
      status: 'canceled',
      created: 200,
      metadata: {},
      discounts: [foundingDiscount],
    });
    mockStripe.subscriptions.list.mockResolvedValue({ data: [{ id: 'sub_first', status: 'active', created: 100 }] });

    await service.paymentSucceeded(paid(2320));

    expect(foundingSeats.confirm).not.toHaveBeenCalled();
  });

  it('does not confirm on the $0 invoice that starts a trial', async () => {
    const { service, foundingSeats } = makeStripeService();

    await service.paymentSucceeded(paid(0));

    expect(foundingSeats.confirm).not.toHaveBeenCalled();
  });

  it('creates no seat for a paid invoice on a subscription without the founding coupon', async () => {
    const { service, foundingSeats } = makeStripeService();
    mockStripe.subscriptions.retrieve.mockResolvedValue({ id: 'sub_1', customer: 'cus_1', status: 'active', metadata: {}, discounts: [otherDiscount] });

    await service.paymentSucceeded(paid(2900));

    expect(foundingSeats.confirm).not.toHaveBeenCalled();
  });

  it('still records the payment when confirming the seat fails', async () => {
    const { service, foundingSeats, billingEvents } = makeStripeService();
    foundingSeats.confirm.mockRejectedValue(new Error('db down'));
    jest.spyOn(console, 'error').mockImplementation(() => undefined);

    await expect(service.paymentSucceeded(paid(2320))).resolves.toEqual({ ok: true });
    expect(billingEvents.record).toHaveBeenCalledWith(expect.objectContaining({ type: 'PAYMENT_SUCCEEDED' }));
  });
});

describe('subscription deleted → seat released', () => {
  const deleted = (id: string) =>
    ({
      type: 'customer.subscription.deleted',
      id: 'evt_del',
      data: { object: { id, customer: 'cus_1', status: 'canceled', cancellation_details: {} } },
    }) as any;

  it('releases the seat of the subscription that ended, by its id', async () => {
    const { service, foundingSeats } = makeStripeService();

    await service.deleteSubscription(deleted('sub_1'));

    expect(foundingSeats.release).toHaveBeenCalledWith('sub_1');
  });

  it('still ends the subscription when releasing the seat fails', async () => {
    const { service, foundingSeats, subscriptionService } = makeStripeService();
    foundingSeats.release.mockRejectedValue(new Error('db down'));
    jest.spyOn(console, 'error').mockImplementation(() => undefined);

    await service.deleteSubscription(deleted('sub_1'));

    expect(subscriptionService.deleteSubscription).toHaveBeenCalled();
  });

  it("releases only the duplicate's id when the survivor keeps the org on its plan", async () => {
    const { service, foundingSeats } = makeStripeService();
    mockStripe.subscriptions.list.mockResolvedValue({
      data: [{ id: 'sub_survivor', status: 'active', cancel_at: null, metadata: { uniqueId: 'u', billing: 'PRO', period: 'MONTHLY' } }],
    });

    await service.deleteSubscription(deleted('sub_dup'));

    expect(foundingSeats.release).toHaveBeenCalledWith('sub_dup');
    expect(foundingSeats.release).not.toHaveBeenCalledWith('sub_survivor');
  });
});

describe('a founding member changes plan', () => {
  const existing = {
    data: [{ id: 'sub_1', status: 'active', items: { data: [{ id: 'si_1', price: { unit_amount: 2320 } }] } }],
  };

  function member() {
    const ctx = makeStripeService();
    ctx.foundingSeats.isMember.mockResolvedValue(true);
    ctx.subscriptionService.getSubscription.mockResolvedValue({ id: 'row_1' });
    mockStripe.subscriptions.list.mockResolvedValue(existing);
    return ctx;
  }

  it('gets the yearly founding discount when switching monthly → yearly', async () => {
    const { service } = member();
    stubCatalog('STANDARD', 'YEARLY');

    await service.subscribe('ud', ORG.id, 'user_1', yearly, false);

    expect(mockStripe.subscriptions.update.mock.calls[0][1].discounts).toEqual([{ coupon: 'founding_yearly' }]);
  });

  it('keeps the monthly founding discount on a tier change', async () => {
    const { service } = member();
    stubCatalog('PRO', 'MONTHLY');

    await service.subscribe('ud', ORG.id, 'user_1', { billing: 'PRO', period: 'MONTHLY' } as any, false);

    expect(mockStripe.subscriptions.update.mock.calls[0][1].discounts).toEqual([{ coupon: 'founding_monthly' }]);
  });

  it('previews the upgrade with the founding discount it will get', async () => {
    const { service } = member();
    stubCatalog('STANDARD', 'YEARLY');
    mockStripe.invoices.createPreview.mockResolvedValue({ amount_due: 15290 });

    await expect(service.prorate(ORG.id, yearly)).resolves.toEqual({ price: 152.9 });
    expect(mockStripe.invoices.createPreview.mock.calls[0][0].discounts).toEqual([{ coupon: 'founding_yearly' }]);
  });

  it('changes nothing about discounts for a customer who is not a founding member', async () => {
    const { service, foundingSeats } = member();
    foundingSeats.isMember.mockResolvedValue(false);
    stubCatalog('STANDARD', 'YEARLY');

    await service.subscribe('ud', ORG.id, 'user_1', yearly, false);

    expect(mockStripe.subscriptions.update.mock.calls[0][1]).not.toHaveProperty('discounts');
  });
});

describe('trial pixel value', () => {
  it('reports the founding price a founding trial will pay', async () => {
    const { service } = makeStripeService();
    mockStripe.subscriptions.retrieve.mockResolvedValue({ id: 'sub_1', discounts: [foundingDiscount] });
    const track = jest.spyOn(service as any, 'trackSubscription').mockResolvedValue(undefined);

    await service.createSubscription(created({ status: 'trialing' }));

    expect(track.mock.calls[0][3].value).toBeCloseTo(23.2);
  });

  it('reports the full price for a regular trial', async () => {
    const { service } = makeStripeService();
    const track = jest.spyOn(service as any, 'trackSubscription').mockResolvedValue(undefined);

    await service.createSubscription(created({ status: 'trialing', discounts: [] }));

    expect(track.mock.calls[0][3].value).toBe(29);
  });
});

describe('Stripe unreachable while reading the coupon', () => {
  it('creates the subscription and holds no seat', async () => {
    const { service, foundingSeats, subscriptionService } = makeStripeService();
    mockStripe.subscriptions.retrieve.mockRejectedValue(new Error('stripe down'));

    await service.createSubscription(created());

    expect(foundingSeats.hold).not.toHaveBeenCalled();
    expect(subscriptionService.createOrUpdateSubscription).toHaveBeenCalled();
  });
});
