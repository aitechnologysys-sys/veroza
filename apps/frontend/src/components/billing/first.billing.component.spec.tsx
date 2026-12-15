/**
 * @jest-environment @happy-dom/jest-environment
 */
// The paywall with and without the founding offer. The app shell around it
// (selectors, menus, Stripe.js) is stubbed; the founding pieces are real.
import { createElement, type ReactNode } from 'react';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import { SWRConfig } from 'swr';

const mockFetch = jest.fn();
const mockEmbedded = jest.fn();
const stub = () => null;

jest.mock('@gitroom/helpers/utils/custom.fetch', () => ({ useFetch: () => mockFetch }));
const mockFeatures = { publicApi: false, aiAgent: false, webhooks: false, repeatPosts: false, clipping: false };
jest.mock('@gitroom/react/helpers/variable.context', () => ({
  useVariables: () => ({ stripeClient: 'pk_test' }),
  useFeatures: () => mockFeatures,
}));
jest.mock('@stripe/stripe-js', () => ({ loadStripe: () => Promise.resolve({}) }));
jest.mock('next/dynamic', () => () => (props: any) => {
  if (props.secret) mockEmbedded(props);
  return null;
});
jest.mock('@gitroom/react/translation/get.transation.service.client', () => ({
  useT: () => (_key: string, fallback: string) => fallback,
}));
jest.mock('@gitroom/react/toaster/toaster', () => ({ useToaster: () => ({ show: jest.fn() }) }));
jest.mock('@gitroom/frontend/components/layout/user.context', () => ({ useUser: () => ({ allowTrial: true, tier: { current: 'FREE' } }) }));
jest.mock('@gitroom/frontend/components/layout/dubAnalytics', () => ({ useDubClickId: () => undefined }));
jest.mock('@gitroom/frontend/components/layout/organization.selector', () => ({ OrganizationSelector: stub }));
jest.mock('@gitroom/frontend/components/layout/language.component', () => ({ LanguageComponent: stub }));
jest.mock('@gitroom/frontend/components/new-layout/sentry.feedback.component', () => ({ AttachToFeedbackIcon: stub }));
jest.mock('@gitroom/frontend/components/notifications/notification.component', () => ({ __esModule: true, default: stub }));
jest.mock('@gitroom/frontend/components/ui/logo-text.component', () => ({ LogoTextComponent: stub }));
jest.mock('@gitroom/frontend/components/layout/loading', () => ({ LoadingComponent: () => 'loading' }));
jest.mock('@gitroom/frontend/components/billing/faq.component', () => ({ FAQComponent: stub, FAQSection: stub }));
jest.mock('@gitroom/frontend/components/layout/logout.component', () => ({ LogoutComponent: stub }));
jest.mock('@gitroom/frontend/components/developer/developer.icon.component', () => ({ DeveloperIconComponent: stub }));
jest.mock('@gitroom/frontend/components/layout/invoices.component', () => ({ InvoicesComponent: stub }));

import { FirstBillingComponent, useBillingFeatures } from '@gitroom/frontend/components/billing/first.billing.component';
import { renderHook } from '@testing-library/react';

const respond = (checkout: Record<string, unknown>) =>
  mockFetch.mockImplementation(async (url: string) => ({
    ok: true,
    json: async () =>
      url === '/billing/embedded'
        ? checkout
        : url === '/public/founding-seats'
        ? { total: 100, left: 63, state: 'open' }
        : {},
  }));

const renderPaywall = () =>
  render(
    createElement(
      SWRConfig,
      { value: { provider: () => new Map() } },
      createElement(FirstBillingComponent) as ReactNode
    )
  );

const standardCard = () => screen.getByText('Standard').parentElement!;

beforeEach(() => {
  mockFetch.mockReset();
  mockEmbedded.mockReset();
});

describe('paywall', () => {
  it('shows the founding offer, founding prices and no promo code field', async () => {
    respond({ client_secret: 'cs_1', founding: { percent: 20, period: 'MONTHLY' } });

    renderPaywall();

    await waitFor(() => expect(screen.getByRole('region', { name: 'Founding offer' })).toBeTruthy());
    await waitFor(() => expect(screen.getByText('63 of 100 seats left')).toBeTruthy());
    expect(within(standardCard()).getByText('.20')).toBeTruthy();
    expect(within(standardCard()).getByText('$29')).toBeTruthy();
    const props = mockEmbedded.mock.calls.at(-1)[0];
    expect(props.showCoupon).toBe(false);
    expect(typeof props.beforeConfirm).toBe('function');
  });

  it('is the regular paywall for everyone else', async () => {
    respond({ client_secret: 'cs_1' });

    renderPaywall();

    await waitFor(() => expect(mockEmbedded).toHaveBeenCalled());
    expect(screen.queryByRole('region', { name: 'Founding offer' })).toBeNull();
    expect(within(standardCard()).getByText('$29')).toBeTruthy();
    const props = mockEmbedded.mock.calls.at(-1)[0];
    expect(props.showCoupon).toBe(true);
    expect(props.beforeConfirm).toBeUndefined();
    expect(mockFetch).not.toHaveBeenCalledWith('/public/founding-seats');
  });
});

describe('paywall when the last founding seat goes while paying', () => {
  it('stops the payment, reloads the checkout at the regular price and says so', async () => {
    let embeddedCalls = 0;
    mockFetch.mockImplementation(async (url: string) => ({
      ok: true,
      json: async () => {
        if (url === '/billing/embedded') {
          embeddedCalls += 1;
          return embeddedCalls === 1
            ? { client_secret: 'cs_1', founding: { percent: 20, period: 'MONTHLY' } }
            : { client_secret: 'cs_2' };
        }
        if (url === '/billing/founding/reserve') return { result: 'full' };
        return { total: 100, left: 1, state: 'open' };
      },
    }));

    renderPaywall();
    await waitFor(() => expect(mockEmbedded.mock.calls.at(-1)?.[0].beforeConfirm).toBeDefined());

    let allowed = true;
    await act(async () => {
      allowed = await mockEmbedded.mock.calls.at(-1)[0].beforeConfirm();
    });

    expect(allowed).toBe(false);
    await waitFor(() => expect(screen.getByRole('status').textContent).toContain('nothing was charged'));
    expect(embeddedCalls).toBe(2);
    expect(screen.queryByRole('region', { name: 'Founding offer' })).toBeNull();
  });
});

// The agent and clipping are switched off for YouTube verification, so plans
// must not sell them (features/youtube-automation-off).
describe('plan feature lines', () => {
  const lines = () => renderHook(() => useBillingFeatures('ULTIMATE')).result.current.map((f: any) => f.label);
  afterEach(() => {
    mockFeatures.aiAgent = false;
    mockFeatures.clipping = false;
  });

  it('AI copilots and clipping hidden while the agent and clipping are off', () => {
    const text = JSON.stringify(lines());
    expect(text).not.toContain('AI copilots');
    expect(text).not.toContain('clipping');
    expect(text).toContain('AI');
  });

  it('AI copilots and clipping listed while the agent and clipping are on', () => {
    mockFeatures.aiAgent = true;
    mockFeatures.clipping = true;
    const text = JSON.stringify(lines());
    expect(text).toContain('AI copilots');
    expect(text).toContain('clipping');
  });
});
