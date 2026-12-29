/**
 * @jest-environment @happy-dom/jest-environment
 */
// Everything the frame offers on every page. Each part is a marker here.
import { createElement } from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';

const mockPart = (name: string) => () => jest.requireActual('react').createElement('i', { 'data-testid': name });
const mockPass = ({ children }: any) => children;
const mockState: any = {};

jest.mock('next/dynamic', () => ({ __esModule: true, default: () => mockPart('mode') }));
jest.mock('next/navigation', () => ({
  usePathname: () => '/analytics',
  useSearchParams: () => new URLSearchParams(),
}));
jest.mock('swr', () => ({ __esModule: true, default: () => ({ data: mockState.user, mutate: jest.fn() }) }));
jest.mock('@gitroom/helpers/utils/custom.fetch', () => ({ useFetch: () => jest.fn() }));
jest.mock('@gitroom/react/helpers/variable.context', () => ({
  useVariables: () => ({ backendUrl: '', billingEnabled: true, isGeneral: true }),
}));
jest.mock('@gitroom/react/translation/get.transation.service.client', () => ({
  useT: () => (_key: string, fallback: string) => fallback,
}));
jest.mock('@copilotkit/react-core', () => ({ CopilotKit: mockPass }));
jest.mock('@gitroom/react/helpers/mantine.wrapper', () => ({ MantineWrapper: mockPass }));
jest.mock('@gitroom/react/sentry/initialize.sentry.client', () => ({ setSentryUser: jest.fn() }));
jest.mock('@gitroom/frontend/components/layout/set.timezone', () => ({ setUserTimezone: jest.fn() }));
jest.mock('@gitroom/frontend/components/layout/check.payment', () => ({ CheckPayment: mockPass }));
jest.mock('@gitroom/frontend/components/layout/user.context', () => ({
  ContextWrapper: mockPass,
  useUser: () => mockState.user,
}));
jest.mock('@gitroom/frontend/components/new-layout/logo', () => ({ Logo: mockPart('logo') }));
jest.mock('@gitroom/frontend/components/layout/top.tip', () => ({ ToolTip: mockPart('tooltip') }));
jest.mock('@gitroom/frontend/components/media/media.component', () => ({ ShowMediaBoxModal: mockPart('media-box') }));
jest.mock('@gitroom/frontend/components/launches/helpers/linkedin.component', () => ({
  ShowLinkedinCompany: mockPart('linkedin'),
}));
jest.mock('@gitroom/frontend/components/launches/helpers/media.settings.component', () => ({
  MediaSettingsLayout: mockPart('media-settings'),
}));
jest.mock('@gitroom/react/toaster/toaster', () => ({ Toaster: mockPart('toaster') }));
jest.mock('@gitroom/frontend/components/post-url-selector/post.url.selector', () => ({
  ShowPostSelector: mockPart('post-selector'),
}));
jest.mock('@gitroom/frontend/components/layout/new.subscription', () => ({
  NewSubscription: mockPart('new-subscription'),
}));
jest.mock('@gitroom/frontend/components/layout/support', () => ({ Support: mockPart('support') }));
jest.mock('@gitroom/frontend/components/layout/continue.provider', () => ({ ContinueProvider: mockPart('continue') }));
jest.mock('@gitroom/frontend/components/layout/impersonate', () => ({ Impersonate: mockPart('impersonate') }));
jest.mock('@gitroom/frontend/components/layout/announcement.banner', () => ({
  AnnouncementBanner: mockPart('announcement'),
}));
jest.mock('@gitroom/frontend/components/layout/title', () => ({ Title: mockPart('title') }));
jest.mock('@gitroom/frontend/components/layout/top.menu', () => ({ TopMenu: mockPart('menu') }));
jest.mock('@gitroom/frontend/components/layout/language.component', () => ({ LanguageComponent: mockPart('language') }));
jest.mock('@gitroom/frontend/components/layout/chrome.extension.component', () => ({
  ChromeExtensionComponent: mockPart('extension'),
}));
jest.mock('@gitroom/frontend/components/notifications/notification.component', () => ({
  __esModule: true,
  default: mockPart('notifications'),
}));
jest.mock('@gitroom/frontend/components/layout/organization.selector', () => ({
  OrganizationSelector: mockPart('organization'),
}));
jest.mock('@gitroom/frontend/components/layout/invoices.component', () => ({ InvoicesComponent: mockPart('invoices') }));
jest.mock('@gitroom/frontend/components/layout/streak.component', () => ({ StreakComponent: mockPart('streak') }));
jest.mock('@gitroom/frontend/components/layout/pre-condition.component', () => ({
  PreConditionComponent: mockPart('pre-condition'),
}));
jest.mock('@gitroom/frontend/components/new-layout/sentry.feedback.component', () => ({
  AttachToFeedbackIcon: mockPart('feedback'),
}));
jest.mock('@gitroom/frontend/components/billing/first.billing.component', () => ({
  FirstBillingComponent: mockPart('first-billing'),
}));
jest.mock('@gitroom/frontend/components/launches/new.post', () => ({ NewPost: mockPart('create-post') }));
jest.mock('@gitroom/frontend/components/layout/gtm.component', () => ({ TrialTracker: mockPart('trial') }));

import { LayoutComponent } from '@gitroom/frontend/components/new-layout/layout.component';
import { HeaderSlot } from '@gitroom/frontend/components/new-layout/header.slot';

const show = (user: any = {}) => {
  mockState.user = { id: 'u', orgId: 'o', tier: 'PRO', ...user };
  return render(createElement(LayoutComponent, null, createElement('p', null, 'the page')));
};

describe('app frame', () => {
  afterEach(cleanup);

  it('has the page, the menu and every top bar control once', () => {
    show();

    expect(screen.getByText('the page')).toBeTruthy();
    for (const part of [
      'logo',
      'menu',
      'title',
      'streak',
      'organization',
      'invoices',
      'mode',
      'language',
      'extension',
      'feedback',
      'notifications',
      'support',
      'announcement',
      'create-post',
    ]) {
      expect(screen.getAllByTestId(part)).toHaveLength(1);
    }
    expect(screen.queryByTestId('impersonate')).toBeNull();
  });

  it('support can act as a customer', () => {
    show({ admin: true });

    expect(screen.getByTestId('impersonate')).toBeTruthy();
  });

  it('a new account picks a plan before it sees the app', () => {
    show({ tier: 'FREE' });

    expect(screen.getByTestId('first-billing')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Source code' })).toBeTruthy();
    expect(screen.queryByText('the page')).toBeNull();
  });

  it('the rest of the top bar is behind the More button', () => {
    show();
    const rest = screen.getByTestId('language').parentElement!;
    expect(rest.className).toContain('!hidden');
    fireEvent.click(screen.getByLabelText('More options'));

    expect(rest.className).not.toContain('!hidden');
    fireEvent.click(screen.getByTestId('language'));
    expect(rest.className).toContain('!hidden');
  });

  it('Escape closes the More menu and goes back to its button', () => {
    show();
    const button = screen.getByLabelText('More options');
    fireEvent.click(button);
    fireEvent.keyDown(screen.getByTestId('language'), { key: 'Escape' });

    expect(button.getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(button);
  });

  it('a page puts its own controls in the top bar', () => {
    mockState.user = { id: 'u', orgId: 'o', tier: 'PRO' };
    render(createElement(LayoutComponent, null, createElement(HeaderSlot, { name: 'tools' }, 'week or month')));

    expect(document.getElementById('header-tools')!.textContent).toBe('week or month');
  });

  it('the phone menu opens from its button', () => {
    const { container } = show();
    const menu = container.querySelector('#left-menu')!.parentElement!;
    expect(menu.className).toContain('mobile:hidden');
    act(() => {
      fireEvent.click(screen.getByLabelText('Open menu'));
    });

    expect(menu.className).not.toContain('mobile:hidden');
  });
});
