// The cancel-flow retention coupon must never replace a founding discount.
jest.mock('stripe', () =>
  jest.requireActual('./stripe.service.spec-helpers').stripeModuleMock()
);

import { ORG, makeStripeService, mockStripe, resetStripeMocks } from './stripe.service.spec-helpers';

const ORIGINAL = process.env.STRIPE_DISCOUNT_ID;

beforeEach(() => {
  resetStripeMocks();
  mockStripe.charges.list.mockResolvedValue({ data: [{ amount: 2900 }] });
});

afterAll(() => {
  if (ORIGINAL === undefined) delete process.env.STRIPE_DISCOUNT_ID;
  else process.env.STRIPE_DISCOUNT_ID = ORIGINAL;
});

describe('applyDiscount', () => {
  it('does nothing when no retention coupon is configured (production today)', async () => {
    delete process.env.STRIPE_DISCOUNT_ID;
    const { service } = makeStripeService();

    await expect(service.applyDiscount(ORG)).resolves.toBe(false);
    expect(mockStripe.subscriptions.update).not.toHaveBeenCalled();
  });

  it('never replaces a discount the subscription already has (founding)', async () => {
    process.env.STRIPE_DISCOUNT_ID = 'retention_50';
    const { service } = makeStripeService();
    mockStripe.subscriptions.list.mockResolvedValue({
      data: [{ id: 'sub_1', status: 'active', items: { data: [{ price: { recurring: { interval: 'month' } } }] }, discounts: [{ id: 'di_founding' }] }],
    });

    await expect(service.applyDiscount(ORG)).resolves.toBe(false);
    expect(mockStripe.subscriptions.update).not.toHaveBeenCalled();
  });

  it('still applies the retention coupon to an eligible monthly subscription without a discount', async () => {
    process.env.STRIPE_DISCOUNT_ID = 'retention_50';
    const { service } = makeStripeService();
    mockStripe.subscriptions.list.mockResolvedValue({
      data: [{ id: 'sub_1', status: 'active', items: { data: [{ price: { recurring: { interval: 'month' } } }] }, discounts: [] }],
    });

    await expect(service.applyDiscount(ORG)).resolves.toBe(true);
    expect(mockStripe.subscriptions.update).toHaveBeenCalledWith('sub_1', { discounts: [{ coupon: 'retention_50' }] });
  });
});
