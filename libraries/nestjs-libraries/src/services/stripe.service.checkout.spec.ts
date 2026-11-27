// Behaviour of checkout and the subscription webhooks that the founding offer
// must not change for customers who don't get it.
const mockStripe = {
  customers: { create: jest.fn(), update: jest.fn() },
  products: { list: jest.fn(), create: jest.fn() },
  prices: { list: jest.fn(), create: jest.fn() },
  promotionCodes: { list: jest.fn() },
  coupons: { list: jest.fn() },
  checkout: { sessions: { create: jest.fn() } },
  subscriptions: { list: jest.fn(), retrieve: jest.fn(), update: jest.fn() },
  invoices: { list: jest.fn() },
  billingPortal: {
    sessions: { create: jest.fn() },
    configurations: { list: jest.fn(), create: jest.fn(), update: jest.fn() },
  },
};
jest.mock('stripe', () => jest.fn().mockImplementation(() => mockStripe));

import { StripeService } from '@gitroom/nestjs-libraries/services/stripe.service';
import { pricing } from '@gitroom/nestjs-libraries/database/prisma/subscriptions/pricing';

const ORG = { id: 'org_1', name: 'Acme', paymentId: 'cus_1' } as any;

function makeService() {
  const subscriptionService = {
    getSubscription: jest.fn().mockResolvedValue(null),
    setSubscriptionStatus: jest.fn(),
    deleteSubscription: jest.fn(),
    createOrUpdateSubscription: jest.fn(),
    updateCustomerId: jest.fn(),
  };
  const organizationService = {
    getOrgById: jest.fn().mockResolvedValue(ORG),
    getOrgByCustomerId: jest.fn().mockResolvedValue(ORG),
  };
  const userService = {
    getUserById: jest.fn().mockResolvedValue({ email: 'dana@example.com' }),
  };
  const billingEvents = { record: jest.fn() };
  const service = new StripeService(
    subscriptionService as any,
    organizationService as any,
    userService as any,
    {} as any,
    billingEvents as any,
    {} as any
  );
  return { service, subscriptionService, billingEvents };
}

function stubCatalog(billing: 'STANDARD' | 'PRO', period: 'MONTHLY' | 'YEARLY') {
  const amount =
    (period === 'MONTHLY' ? pricing[billing].month_price : pricing[billing].year_price) * 100;
  mockStripe.products.list.mockResolvedValue({ data: [{ id: 'prod_1', name: billing }] });
  mockStripe.prices.list.mockResolvedValue({
    data: [
      {
        id: 'price_1',
        unit_amount: amount,
        currency: 'usd',
        recurring: { interval: period === 'MONTHLY' ? 'month' : 'year' },
      },
    ],
  });
}

beforeEach(() => {
  jest.clearAllMocks();
  mockStripe.subscriptions.list.mockResolvedValue({ data: [] });
  mockStripe.checkout.sessions.create.mockResolvedValue({ client_secret: 'cs_secret', url: 'https://stripe.test/c' });
  mockStripe.promotionCodes.list.mockResolvedValue({ data: [] });
  mockStripe.invoices.list.mockResolvedValue({ data: [] });
  mockStripe.billingPortal.configurations.list.mockResolvedValue({ data: [] });
  mockStripe.billingPortal.configurations.create.mockResolvedValue({ id: 'bpc_1' });
  mockStripe.billingPortal.sessions.create.mockResolvedValue({ url: 'https://stripe.test/portal' });
});

describe('embedded checkout (paywall)', () => {
  it('lets monthly customers type a promo code and looks up auto-apply codes', async () => {
    const { service } = makeService();
    stubCatalog('STANDARD', 'MONTHLY');
    mockStripe.promotionCodes.list.mockResolvedValue({
      data: [{ code: 'WELCOME', metadata: { autoapply: 'true' }, promotion: { coupon: { metadata: {} } } }],
    });

    const result = await service.embedded('ud', ORG.id, 'user_1', { billing: 'STANDARD', period: 'MONTHLY' } as any, true);

    const params = mockStripe.checkout.sessions.create.mock.calls[0][0];
    expect(params.allow_promotion_codes).toBe(true);
    expect(params.discounts).toBeUndefined();
    expect(params.subscription_data.trial_period_days).toBe(7);
    expect(result).toEqual({ client_secret: 'cs_secret', auto_apply_coupon: 'WELCOME' });
  });

  it('gives yearly customers no promo code field and no auto-apply code', async () => {
    const { service } = makeService();
    stubCatalog('STANDARD', 'YEARLY');

    const result = await service.embedded('ud', ORG.id, 'user_1', { billing: 'STANDARD', period: 'YEARLY' } as any, false);

    const params = mockStripe.checkout.sessions.create.mock.calls[0][0];
    expect(params.allow_promotion_codes).toBe(false);
    expect(params.subscription_data.trial_period_days).toBeUndefined();
    expect(mockStripe.promotionCodes.list).not.toHaveBeenCalled();
    expect(result).toEqual({ client_secret: 'cs_secret' });
  });

  it('blocks a second checkout while the customer has a live subscription', async () => {
    const { service } = makeService();
    mockStripe.subscriptions.list.mockResolvedValue({ data: [{ id: 'sub_1', status: 'trialing' }] });

    await expect(
      service.embedded('ud', ORG.id, 'user_1', { billing: 'STANDARD', period: 'MONTHLY' } as any, true)
    ).resolves.toEqual({ blocked: true });
    expect(mockStripe.checkout.sessions.create).not.toHaveBeenCalled();
  });
});

describe('subscribe', () => {
  it('sends an org without a subscription to hosted checkout', async () => {
    const { service } = makeService();
    stubCatalog('PRO', 'MONTHLY');

    await service.subscribe('ud', ORG.id, 'user_1', { billing: 'PRO', period: 'MONTHLY' } as any, true);

    const params = mockStripe.checkout.sessions.create.mock.calls[0][0];
    expect(params.success_url).toContain('/launches');
    expect(params.allow_promotion_codes).toBe(true);
  });

  it('changes the plan of an existing subscription in place without touching discounts', async () => {
    const { service, subscriptionService } = makeService();
    subscriptionService.getSubscription.mockResolvedValue({ id: 'row_1' });
    stubCatalog('PRO', 'YEARLY');
    mockStripe.subscriptions.list.mockResolvedValue({
      data: [{ id: 'sub_1', status: 'active', items: { data: [{ id: 'si_1', price: { unit_amount: 2900 } }] } }],
    });

    await service.subscribe('ud', ORG.id, 'user_1', { billing: 'PRO', period: 'YEARLY' } as any, false);

    const [subId, params] = mockStripe.subscriptions.update.mock.calls[0];
    expect(subId).toBe('sub_1');
    expect(params.items[0]).toMatchObject({ id: 'si_1', price: 'price_1' });
    expect(params.discounts).toBeUndefined();
    expect(mockStripe.checkout.sessions.create).not.toHaveBeenCalled();
  });
});

describe('webhooks', () => {
  it('records a paid invoice and refreshes the subscription status', async () => {
    const { service, subscriptionService, billingEvents } = makeService();
    mockStripe.subscriptions.retrieve.mockResolvedValue({ id: 'sub_1', customer: 'cus_1', status: 'active', metadata: {} });

    await service.paymentSucceeded({
      data: {
        object: {
          id: 'in_1',
          amount_paid: 2900,
          currency: 'usd',
          billing_reason: 'subscription_cycle',
          parent: { subscription_details: { subscription: 'sub_1' } },
        },
      },
    } as any);

    expect(billingEvents.record).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'PAYMENT_SUCCEEDED', organizationId: ORG.id, amount: 2900 })
    );
    expect(subscriptionService.setSubscriptionStatus).toHaveBeenCalledWith('cus_1', 'ACTIVE');
  });

  it('keeps the org on its plan when a duplicate subscription is deleted and another is live', async () => {
    const { service, subscriptionService } = makeService();
    mockStripe.subscriptions.list.mockResolvedValue({
      data: [{ id: 'sub_survivor', status: 'active', cancel_at: null, metadata: { uniqueId: 'u', billing: 'PRO', period: 'MONTHLY' } }],
    });

    await service.deleteSubscription({
      type: 'customer.subscription.deleted',
      id: 'evt_1',
      data: { object: { id: 'sub_dup', customer: 'cus_1', status: 'canceled', cancellation_details: {} } },
    } as any);

    expect(subscriptionService.deleteSubscription).not.toHaveBeenCalled();
    expect(subscriptionService.createOrUpdateSubscription).toHaveBeenCalled();
  });

  it('drops the org to its terminal state when the last subscription is deleted', async () => {
    const { service, subscriptionService } = makeService();

    await service.deleteSubscription({
      type: 'customer.subscription.deleted',
      id: 'evt_2',
      data: { object: { id: 'sub_1', customer: 'cus_1', status: 'canceled', cancellation_details: { reason: 'cancellation_requested' } } },
    } as any);

    expect(subscriptionService.deleteSubscription).toHaveBeenCalledWith('cus_1', 'stripe', 'CANCELED');
  });
});
