/**
 * @jest-environment @happy-dom/jest-environment
 */
// Clipping is off for YouTube verification (features/youtube-automation-off), so
// the billing page must not show clipping minutes as part of the plan's usage.
import { createElement } from 'react';
import { render, screen } from '@testing-library/react';

const mockFeatures = { publicApi: false, aiAgent: false, webhooks: false, repeatPosts: false, clipping: false };

jest.mock('@gitroom/react/helpers/variable.context', () => ({
  useFeatures: () => mockFeatures,
  useVariables: () => ({}),
}));
jest.mock('@gitroom/react/translation/get.transation.service.client', () => ({
  useT: () => (_key: string, fallback: string) => fallback,
}));
jest.mock('@gitroom/helpers/utils/custom.fetch', () => ({ useFetch: () => jest.fn() }));
jest.mock('swr', () => ({
  __esModule: true,
  default: () => ({ data: { credits: 5, renewsAt: null, trialing: false } }),
  useSWRConfig: () => ({ mutate: jest.fn() }),
}));
jest.mock('@gitroom/frontend/components/billing/first.billing.component', () => ({ useBillingFeatures: () => [] }));
jest.mock('@gitroom/frontend/components/billing/faq.component', () => ({ FAQComponent: () => null }));
jest.mock('@gitroom/frontend/components/billing/billing.history.component', () => ({ BillingHistory: () => null }));
jest.mock('@gitroom/frontend/components/billing/finish.trial', () => ({ FinishTrial: () => null }));
jest.mock('@gitroom/frontend/components/layout/logout.component', () => ({ LogoutComponent: () => null }));
jest.mock('@gitroom/frontend/components/layout/dubAnalytics', () => ({ useDubClickId: () => undefined }));
jest.mock('@gitroom/frontend/components/billing/use.payment.action', () => ({ usePaymentAction: () => jest.fn() }));
jest.mock('@gitroom/frontend/components/layout/new-modal', () => ({ useModals: () => ({ closeAll: jest.fn() }) }));
jest.mock('@gitroom/frontend/components/layout/user.context', () => ({ useUser: () => ({}) }));
jest.mock('next/navigation', () => ({
  useRouter: () => ({ push: jest.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));

import { BillingCycle } from '@gitroom/frontend/components/billing/main.billing.component';

const renderUsage = () => render(createElement(BillingCycle, { tier: 'ULTIMATE', canceled: false }));

describe('billing usage', () => {
  afterEach(() => {
    mockFeatures.clipping = false;
  });

  it('no clipping minutes row while clipping is off', () => {
    renderUsage();
    expect(screen.getByText('AI images')).toBeTruthy();
    expect(screen.queryByText('Clipping minutes')).toBeNull();
  });

  it('clipping minutes row while clipping is on', () => {
    mockFeatures.clipping = true;
    renderUsage();
    expect(screen.getByText('Clipping minutes')).toBeTruthy();
  });
});
