/**
 * @jest-environment @happy-dom/jest-environment
 */
// The plan cards must show what the customer is really charged.
import { render, screen } from '@testing-library/react';

let mockMembership: unknown;

jest.mock('@gitroom/react/helpers/variable.context', () => ({
  useFeatures: () => ({}),
  useVariables: () => ({ isGeneral: true }),
}));
jest.mock('@gitroom/react/translation/get.transation.service.client', () => ({
  useT: () => (_key: string, fallback: string) => fallback,
}));
jest.mock('@gitroom/helpers/utils/custom.fetch', () => ({ useFetch: () => jest.fn() }));
jest.mock('swr', () => ({
  __esModule: true,
  default: (key: string) => ({ data: key === '/billing/founding' ? mockMembership : undefined }),
  useSWRConfig: () => ({ mutate: jest.fn() }),
}));
jest.mock('@gitroom/helpers/utils/use.fire.events', () => ({ useFireEvents: () => jest.fn() }));
jest.mock('@gitroom/helpers/utils/utm.saver', () => ({ useUtmUrl: () => '' }));
jest.mock('@gitroom/react/helpers/use.track', () => ({ useTrack: () => jest.fn() }));
jest.mock('@gitroom/react/toaster/toaster', () => ({ useToaster: () => ({ show: jest.fn() }) }));
jest.mock('@gitroom/frontend/components/billing/first.billing.component', () => ({ useBillingFeatures: () => [] }));
jest.mock('@gitroom/frontend/components/billing/faq.component', () => ({ FAQComponent: () => null }));
jest.mock('@gitroom/frontend/components/billing/billing.history.component', () => ({ BillingHistory: () => null }));
jest.mock('@gitroom/frontend/components/billing/finish.trial', () => ({ FinishTrial: () => null }));
jest.mock('@gitroom/frontend/components/layout/logout.component', () => ({ LogoutComponent: () => null }));
jest.mock('@gitroom/frontend/components/layout/dubAnalytics', () => ({ useDubClickId: () => undefined }));
jest.mock('@gitroom/frontend/components/billing/use.payment.action', () => ({ usePaymentAction: () => jest.fn() }));
jest.mock('@gitroom/frontend/components/layout/new-modal', () => ({ useModals: () => ({ closeAll: jest.fn() }) }));
jest.mock('@gitroom/frontend/components/layout/user.context', () => ({
  useUser: () => ({ tier: { current: 'STANDARD' } }),
}));
jest.mock('next/navigation', () => ({
  useRouter: () => ({ push: jest.fn(), replace: jest.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));

import { MainBillingComponent } from '@gitroom/frontend/components/billing/main.billing.component';

const page = (membership: unknown, period = 'MONTHLY', cancelAt: string | null = null) => {
  mockMembership = membership;
  const sub: any = { subscriptionTier: 'STANDARD', period, cancelAt };
  return render(<MainBillingComponent sub={sub} />).container.textContent;
};

describe('plan prices on the billing page', () => {
  const invite = { percent: 10, endsAt: '2028-01-02T12:00:00.000Z' };

  it('shows the price with a creator code, and the regular one struck through', () => {
    const text = page({ member: false, invite });
    expect(text).toContain('$26.10');
    expect(text).toContain('$29Creator code −10%');
    expect(screen.getByRole('status').textContent).toContain('Your creator code takes');
  });

  it('shows the yearly price with a creator code', () => {
    expect(page({ member: false, invite }, 'YEARLY')).toContain('$250.20');
  });

  it("doesn't promise a later price to a customer who cancelled", () => {
    const text = page({ member: false, invite }, 'MONTHLY', '2027-02-01T12:00:00.000Z');
    expect(text).toContain('You will never be charged again');
    expect(text).toContain('$26.10');
    expect(text).not.toContain('After that you pay the regular price');
  });

  it('shows the regular price without a code', () => {
    const text = page({ member: false });
    expect(text).toContain('$29');
    expect(text).not.toContain('$26.10');
    expect(text).not.toContain('Creator code');
  });

  it('keeps the founding price and its label for members', () => {
    const text = page({ member: true, period: 'MONTHLY', percent: 20, percents: { MONTHLY: 20, YEARLY: 45 } });
    expect(text).toContain('$23.20');
    expect(text).toContain('$29Founding −20%');
  });
});
