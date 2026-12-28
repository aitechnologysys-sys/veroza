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
