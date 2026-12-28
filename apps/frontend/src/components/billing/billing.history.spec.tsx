/**
 * @jest-environment @happy-dom/jest-environment
 */
import { render, screen } from '@testing-library/react';
import { SWRConfig } from 'swr';

const mockFetch = jest.fn();
jest.mock('@gitroom/helpers/utils/custom.fetch', () => ({ useFetch: () => mockFetch }));
jest.mock('@gitroom/react/translation/get.transation.service.client', () => ({
  useT: () => (_key: string, fallback: string) => fallback,
}));
jest.mock('@gitroom/react/form/select', () => ({
  Select: ({ children }: any) => <select>{children}</select>,
}));
jest.mock('@gitroom/frontend/components/layout/set.timezone', () => ({
  fromUtc: () => ({ format: () => '1 Mar, 2027' }),
}));

import { BillingHistory } from '@gitroom/frontend/components/billing/billing.history.component';

const invoice = (id: string, amount: number, total?: number) => ({
  id, number: id, tier: 'PRO', period: 'MONTHLY', description: null, amount, total,
  currency: 'usd', created: 1, periodEnd: 2, status: 'paid', downloadUrl: null, viewUrl: null,
});

it('shows a bill paid by a free month at $0, and still hides trial invoices', async () => {
  mockFetch.mockResolvedValue({
    ok: true,
    json: async () => [invoice('FREE-MONTH', 0, 3920), invoice('TRIAL', 0, 0), invoice('POLAR', 2900)],
  });
  render(
    <SWRConfig value={{ provider: () => new Map() }}>
      <BillingHistory />
    </SWRConfig>
  );
  expect(await screen.findByText('$0.00')).toBeTruthy();
  expect(screen.getByText('$29.00')).toBeTruthy();
  expect(screen.getByText(/FREE-MONTH/)).toBeTruthy();
  expect(screen.queryByText(/TRIAL/)).toBeNull();
});
