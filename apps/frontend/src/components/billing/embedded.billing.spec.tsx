/**
 * @jest-environment @happy-dom/jest-environment
 */
import { useEffect } from 'react';
import { fireEvent, render, waitFor } from '@testing-library/react';

const mockConfirm = jest.fn();
jest.mock('@stripe/react-stripe-js/checkout', () => ({
  CheckoutProvider: ({ children }: any) => children,
  BillingAddressElement: () => null,
  PaymentElement: ({ onReady }: any) => {
    useEffect(() => onReady?.(), []);
    return null;
  },
  useCheckout: () => ({
    type: 'success',
    checkout: { confirm: mockConfirm, lineItems: [], discountAmounts: [], recurring: null, total: {} },
  }),
}));
jest.mock('@gitroom/frontend/components/layout/mode.component', () => ({
  modeEmitter: { on: jest.fn(), removeAllListeners: jest.fn() },
}));
jest.mock('@gitroom/react/toaster/toaster', () => ({ useToaster: () => ({ show: jest.fn() }) }));
jest.mock('@gitroom/react/translation/get.transation.service.client', () => ({
  useT: () => (_key: string, fallback: string) => fallback,
}));

import { EmbeddedBilling } from '@gitroom/frontend/components/billing/embedded.billing';

const submit = (container: HTMLElement) => fireEvent.submit(container.querySelector('form')!);

beforeEach(() => {
  mockConfirm.mockReset();
  mockConfirm.mockResolvedValue({ type: 'success' });
});

describe('EmbeddedBilling before paying', () => {
  it('pays straight away when there is no check (regular checkout)', async () => {
    const { container } = render(<EmbeddedBilling stripe={Promise.resolve({} as any)} secret="cs_1" />);

    submit(container);

    await waitFor(() => expect(mockConfirm).toHaveBeenCalled());
  });

  it('pays once the check (founding seat) passes', async () => {
    const beforeConfirm = jest.fn().mockResolvedValue(true);
    const { container } = render(
      <EmbeddedBilling stripe={Promise.resolve({} as any)} secret="cs_1" beforeConfirm={beforeConfirm} />
    );

    submit(container);

    await waitFor(() => expect(mockConfirm).toHaveBeenCalled());
    expect(beforeConfirm).toHaveBeenCalled();
  });

  it('does not pay when the check fails', async () => {
    const beforeConfirm = jest.fn().mockResolvedValue(false);
    const { container } = render(
      <EmbeddedBilling stripe={Promise.resolve({} as any)} secret="cs_1" beforeConfirm={beforeConfirm} />
    );

    submit(container);

    await waitFor(() => expect(beforeConfirm).toHaveBeenCalled());
    expect(mockConfirm).not.toHaveBeenCalled();
  });
});
