/**
 * @jest-environment @happy-dom/jest-environment
 */
// The paywall with and without the founding offer. The app shell around it
// (selectors, menus, Stripe.js) is stubbed; the founding pieces are real.
import { createElement, type ReactNode } from 'react';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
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
  useT: () => (_key: string, fallback: string, values: Record<string, unknown> = {}) =>
    fallback.replace(/{{(\w+)}}/g, (_match, name) => String(values[name])),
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

describe('paywall with an influencer code', () => {
  const lena = { code: 'LENA', name: 'Lena Park', percent: 0 };
  const founding = { percent: 20, period: 'MONTHLY' };
  // Answers per code, as the backend does.
  const respondPerCode = (answers: Record<string, Record<string, unknown>>) => {
    const codes: string[] = [];
    mockFetch.mockImplementation(async (url: string, init?: { body: string }) => ({
      ok: true,
      json: async () => {
        if (url !== '/billing/embedded') return { total: 100, left: 63, state: 'open', percents: { MONTHLY: 20, YEARLY: 45 } };
        const code = JSON.parse(init!.body).influencerCode || '';
        codes.push(code);
        return { client_secret: `cs_${code}_${codes.length}`, ...answers[code] };
      },
    }));
    return codes;
  };
  const remember = (code: string) =>
    localStorage.setItem('influencerCode', JSON.stringify({ code, savedAt: Date.now() }));
  const addCode = (code: string) => {
    fireEvent.change(screen.getByLabelText('Creator code'), { target: { value: code } });
    fireEvent.click(screen.getByRole('button', { name: 'Add code' }));
  };
  const card = () => screen.findByRole('region', { name: 'Your invitation' });
  const lastCheckout = () => mockEmbedded.mock.calls.at(-1)[0];

  beforeEach(() => localStorage.clear());

  it('sends the code of the link and shows who invited them, at the founding price', async () => {
    const codes = respondPerCode({ LENA: { founding, invite: lena } });
    remember('LENA');
    renderPaywall();
    expect((await card()).textContent).toContain('Lena Park invited you');
    expect((await card()).textContent).toContain('Code LENA is on your order, and you get the founding price.');
    expect(screen.queryByText('Founding 100')).toBeNull();
    expect(within(await card()).getByRole('region', { name: 'Founding offer' })).toBeTruthy();
    expect(within(standardCard()).getByText(/Founding/)).toBeTruthy();
    expect(codes).toEqual(['LENA']);
  });

  it('shows the discount of the code once the seats are gone, and holds no seat', async () => {
    respondPerCode({ LENA: { invite: { ...lena, percent: 10 } } });
    remember('LENA');
    renderPaywall();
    expect((await card()).textContent).toContain('10% off for your first 12 months.');
    expect((await card()).textContent).toContain('every monthly bill');
    expect(within(standardCard()).getByText('.10')).toBeTruthy();
    expect(within(standardCard()).getByText(/LENA/)).toBeTruthy();
    expect(within(standardCard()).queryByText(/Founding/)).toBeNull();
    expect(screen.queryByRole('region', { name: 'Founding offer' })).toBeNull();
    expect(lastCheckout().showCoupon).toBe(false);
    expect(lastCheckout().beforeConfirm).toBeUndefined();

    fireEvent.click(screen.getByText('Yearly'));
    expect((await card()).textContent).toContain('first yearly bill');
  });

  it('lets a customer type a code, and remove it again', async () => {
    const codes = respondPerCode({ LENA: { invite: { ...lena, percent: 10 } } });
    renderPaywall();
    fireEvent.click(await screen.findByText('Did a creator send you? Add their code'));
    expect((screen.getByRole('button', { name: 'Add code' }) as HTMLButtonElement).disabled).toBe(true);
    addCode(' lena ');
    expect(await screen.findByText('Checking...')).toBeTruthy();
    fireEvent.click(within(await card()).getByText('Remove'));
    expect(await screen.findByText('Did a creator send you? Add their code')).toBeTruthy();
    expect(codes.slice(0, 2)).toEqual(['', 'LENA']);
    expect(localStorage.getItem('influencerCode')).not.toContain('LENA');
    expect(lastCheckout().showCoupon).toBe(true);
  });

  it.each([
    ['unknown', "We don't know the code"],
    ['off', 'is no longer active'],
    ['own', 'This is your own code'],
    ['returning', 'Codes are for a first subscription'],
    ['try_again', "We couldn't check the code"],
  ])('explains the problem "%s" and still offers the normal checkout', async (inviteProblem, text) => {
    respondPerCode({ LENA: { inviteProblem } });
    remember('LENA');
    renderPaywall();
    expect((await screen.findByRole('alert')).textContent).toContain(text);
    expect(lastCheckout().secret).toBe('cs_LENA_1');
    fireEvent.click(screen.getByText("I don't have a code"));
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
  });

  it('checks the same code again after a failed check', async () => {
    const answers = { LENA: { inviteProblem: 'try_again' } as Record<string, unknown> };
    respondPerCode(answers);
    remember('LENA');
    renderPaywall();
    await screen.findByRole('alert');
    answers.LENA = { invite: { ...lena, percent: 10 } };
    fireEvent.click(screen.getByRole('button', { name: 'Add code' }));
    expect((await card()).textContent).toContain('Lena Park invited you');
  });

  it('keeps the code when the last founding seat goes while paying', async () => {
    let first = true;
    mockFetch.mockImplementation(async (url: string, init?: { body?: string }) => ({
      ok: true,
      json: async () => {
        if (url === '/billing/founding/reserve') return { result: 'full' };
        if (url !== '/billing/embedded') return { total: 100, left: 1, state: 'open' };
        expect(JSON.parse(init!.body!).influencerCode).toBe('LENA');
        const answer = first
          ? { client_secret: 'cs_1', founding, invite: lena }
          : { client_secret: 'cs_2', invite: { ...lena, percent: 10 } };
        first = false;
        return answer;
      },
    }));
    remember('LENA');
    renderPaywall();
    await card();
    await act(async () => {
      await lastCheckout().beforeConfirm();
    });
    await waitFor(async () => expect((await card()).textContent).toContain('your code applies instead. Nothing was charged.'));
    expect(screen.queryByText(/now shows the regular price/)).toBeNull();
  });

  it('brings the card into view once a typed code is accepted, but not for a link', async () => {
    const scrolled = jest.fn();
    Element.prototype.scrollIntoView = scrolled;
    respondPerCode({ LENA: { invite: { ...lena, percent: 10 } } });
    remember('LENA');
    const { unmount } = renderPaywall();
    await card();
    expect(scrolled).not.toHaveBeenCalled();
    unmount();
    localStorage.clear();
    renderPaywall();
    fireEvent.click(await screen.findByText('Did a creator send you? Add their code'));
    addCode('LENA');
    await card();
    expect(scrolled).toHaveBeenCalledTimes(1);
  });

  it('keeps the card, not the form, when another plan loads after typing a code', async () => {
    // two columns, where the card stays in the field's place
    jest.spyOn(window, 'matchMedia').mockReturnValue({ matches: false, addEventListener: jest.fn(), removeEventListener: jest.fn() } as any);
    respondPerCode({ LENA: { invite: { ...lena, percent: 10 } } });
    renderPaywall();
    fireEvent.click(await screen.findByText('Did a creator send you? Add their code'));
    addCode('LENA');
    await card();
    fireEvent.click(screen.getByText('Yearly'));
    expect(screen.queryByLabelText('Creator code')).toBeNull();
    expect(screen.getByRole('region', { name: 'Your invitation' })).toBeTruthy();
    expect((await card()).textContent).toContain('first yearly bill');
    jest.restoreAllMocks();
  });

  it.each([true, false])('shows who invited them once, above the plans on one column (%s)', async (matches) => {
    jest.spyOn(window, 'matchMedia').mockReturnValue({ matches, addEventListener: jest.fn(), removeEventListener: jest.fn() } as any);
    respondPerCode({ LENA: { invite: { ...lena, percent: 10 } } });
    remember('LENA');
    renderPaywall();
    const order = (await card()).compareDocumentPosition(screen.getByText('Choose a Plan'));
    expect(!!(order & Node.DOCUMENT_POSITION_FOLLOWING)).toBe(true);
    expect((await card()).closest('.sticky') !== null).toBe(matches);
    jest.restoreAllMocks();
  });

  it('has no code field when the checkout is not Stripe', async () => {
    mockFetch.mockImplementation(async () => ({ ok: true, json: async () => ({ url: '#polar' }) }));
    renderPaywall();
    await waitFor(() => expect(window.location.hash).toBe('#polar'));
    expect(screen.queryByText('Did a creator send you? Add their code')).toBeNull();
  });
});
