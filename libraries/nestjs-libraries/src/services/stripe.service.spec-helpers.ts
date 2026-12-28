// Shared set-up for StripeService specs. A spec mocks the SDK with:
//   jest.mock('stripe', () => jest.requireActual('./stripe.service.spec-helpers').stripeModuleMock());
import { pricing } from '@gitroom/nestjs-libraries/database/prisma/subscriptions/pricing';

export const mockStripe = {
  customers: { create: jest.fn(), update: jest.fn(), listBalanceTransactions: jest.fn(), createBalanceTransaction: jest.fn() },
  products: { list: jest.fn(), create: jest.fn() },
  prices: { list: jest.fn(), create: jest.fn() },
  promotionCodes: { list: jest.fn() },
  coupons: { list: jest.fn(), create: jest.fn(), retrieve: jest.fn() },
  checkout: { sessions: { create: jest.fn() } },
  subscriptions: { list: jest.fn(), retrieve: jest.fn(), update: jest.fn(), cancel: jest.fn() },
  invoices: { list: jest.fn(), createPreview: jest.fn(), retrieve: jest.fn(), pay: jest.fn() },
  paymentMethods: { retrieve: jest.fn(), list: jest.fn() },
  charges: { list: jest.fn() },
  paymentIntents: { create: jest.fn(), cancel: jest.fn(), retrieve: jest.fn() },
  billingPortal: {
    sessions: { create: jest.fn() },
    configurations: { list: jest.fn(), create: jest.fn(), update: jest.fn() },
  },
};

export const stripeModuleMock = () =>
  jest.fn().mockImplementation(() => mockStripe);

export const ORG = { id: 'org_1', name: 'Acme', paymentId: 'cus_1' } as any;

export function makeStripeService() {
  // Required lazily so the SDK mock is in place before the module loads.
  const { StripeService } = require('./stripe.service');
  StripeService.resetFoundingCouponsCache();
  const subscriptionService = {
    getSubscription: jest.fn().mockResolvedValue(null),
    getSubscriptionByOrganizationId: jest.fn().mockResolvedValue(null),
    setSubscriptionStatus: jest.fn(),
    deleteSubscription: jest.fn(),
    createOrUpdateSubscription: jest.fn(),
    updateCustomerId: jest.fn(),
    checkSubscription: jest.fn(),
  };
  const organizationService = {
    getOrgById: jest.fn().mockResolvedValue(ORG),
    getOrgByCustomerId: jest.fn().mockResolvedValue(ORG),
  };
  const userService = {
    getUserById: jest.fn().mockResolvedValue({ email: 'dana@example.com' }),
  };
  const billingEvents = { record: jest.fn() };
  const foundingSeats = {
    isEligible: jest.fn().mockResolvedValue(true),
    reserve: jest.fn().mockResolvedValue('reserved'),
    hold: jest.fn(),
    confirm: jest.fn(),
    release: jest.fn(),
    isMember: jest.fn().mockResolvedValue(false),
    getCount: jest.fn(),
  };
  const influencers = {
    checkCode: jest.fn().mockResolvedValue({ problem: 'unknown' }),
    startReferral: jest.fn(),
  };
  const service = new StripeService(
    subscriptionService as any,
    organizationService as any,
    userService as any,
    {} as any,
    billingEvents as any,
    {} as any,
    foundingSeats as any,
    influencers as any
  );
  return { service, subscriptionService, billingEvents, foundingSeats, influencers };
}

export function stubCatalog(billing: string, period: 'MONTHLY' | 'YEARLY') {
  const amount =
    (period === 'MONTHLY' ? pricing[billing].month_price : pricing[billing].year_price) * 100;
  mockStripe.products.list.mockResolvedValue({ data: [{ id: 'prod_1', name: billing }] });
  mockStripe.prices.list.mockResolvedValue({
    data: [
      {
        id: 'price_1',
        nickname: billing + ' ' + period,
        unit_amount: amount,
        currency: 'usd',
        recurring: { interval: period === 'MONTHLY' ? 'month' : 'year' },
      },
    ],
  });
}

/** Stripe's coupon list, as the SDK's auto-paging call returns it. */
export function stubCoupons(data: unknown[]) {
  mockStripe.coupons.list.mockReturnValue({
    autoPagingToArray: jest.fn().mockResolvedValue(data),
  });
}

/** Founding coupons as the user creates them in Stripe. */
export function stubFoundingCoupons(present = true) {
  stubCoupons(
    present
      ? [
          { id: 'founding_monthly', valid: true, percent_off: 20, metadata: { founding: 'true', period: 'MONTHLY' } },
          { id: 'founding_yearly', valid: true, percent_off: 45, metadata: { founding: 'true', period: 'YEARLY' } },
          { id: 'other', valid: true, percent_off: 50, metadata: {} },
        ]
      : []
  );
}

export function resetStripeMocks() {
  jest.clearAllMocks();
  mockStripe.subscriptions.list.mockResolvedValue({ data: [] });
  mockStripe.checkout.sessions.create.mockResolvedValue({ client_secret: 'cs_secret', url: 'https://stripe.test/c' });
  mockStripe.promotionCodes.list.mockResolvedValue({ data: [] });
  mockStripe.invoices.list.mockResolvedValue({ data: [] });
  mockStripe.billingPortal.configurations.list.mockResolvedValue({ data: [] });
  mockStripe.billingPortal.configurations.create.mockResolvedValue({ id: 'bpc_1' });
  mockStripe.billingPortal.sessions.create.mockResolvedValue({ url: 'https://stripe.test/portal' });
  stubFoundingCoupons(false);
}
