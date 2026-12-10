// Founding members must cancel in the app, where they are warned that the
// founding price ends for good — so the Stripe portal offers no cancel button.
jest.mock('stripe', () =>
  jest.requireActual('./stripe.service.spec-helpers').stripeModuleMock()
);

import { makeStripeService, mockStripe, resetStripeMocks } from './stripe.service.spec-helpers';

beforeEach(() => {
  resetStripeMocks();
  const { StripeService } = require('./stripe.service');
  StripeService.portalConfigurationId = null;
});

describe('customer portal', () => {
  it('is created without subscription cancelling', async () => {
    const { service } = makeStripeService();

    await service.createBillingPortalLink('cus_1');

    const params = mockStripe.billingPortal.configurations.create.mock.calls[0][0];
    expect(params.features.subscription_cancel).toEqual({ enabled: false });
    expect(params.features.payment_method_update).toEqual({ enabled: true });
    expect(params.features.invoice_history).toEqual({ enabled: true });
  });

  it('turns cancelling off on the existing Postaryx configuration too', async () => {
    const { service } = makeStripeService();
    mockStripe.billingPortal.configurations.list.mockResolvedValue({
      data: [{ id: 'bpc_existing', active: true, is_default: false, metadata: { service: 'postaryx' } }],
    });
    mockStripe.billingPortal.configurations.update.mockResolvedValue({ id: 'bpc_existing' });

    await service.createBillingPortalLink('cus_1');

    const [id, params] = mockStripe.billingPortal.configurations.update.mock.calls[0];
    expect(id).toBe('bpc_existing');
    expect(params.features.subscription_cancel).toEqual({ enabled: false });
  });
});
