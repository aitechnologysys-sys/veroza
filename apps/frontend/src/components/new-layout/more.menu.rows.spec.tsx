/**
 * @jest-environment @happy-dom/jest-environment
 */
// The rows of the More menu: each one has its label, keeps its action and hides when it does not apply.
import { createElement } from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { SWRConfig } from 'swr';

const mockOpenModal = jest.fn();
const mockState: any = {};
const mockNone = (): any => null;

jest.mock('@gitroom/helpers/utils/custom.fetch', () => ({
  useFetch: () => async (url: string) => ({
    json: async () => (url === '/sets' ? [{ id: 's1' }] : mockState.organizations),
  }),
}));
jest.mock('@gitroom/react/translation/get.transation.service.client', () => ({
  useT: () => (_key: string, fallback: string) => fallback,
}));
jest.mock('@gitroom/react/helpers/variable.context', () => ({
  useVariables: () => ({ billingEnabled: mockState.billing, isGeneral: true }),
}));
jest.mock('@gitroom/frontend/components/layout/new-modal', () => ({ useModals: () => ({ openModal: mockOpenModal }) }));
jest.mock('@gitroom/frontend/components/layout/user.context', () => ({ useUser: () => mockState.user }));
jest.mock('@gitroom/frontend/components/billing/billing.history.component', () => ({ BillingHistory: mockNone }));
jest.mock('@gitroom/frontend/components/new-launch/modal.wrapper.component', () => ({ ModalWrapperComponent: mockNone }));
jest.mock('react-country-flag', () => ({ __esModule: true, default: mockNone }));
jest.mock('@mantine/core', () => ({}));

import { StreakComponent } from '@gitroom/frontend/components/layout/streak.component';
import ModeComponent from '@gitroom/frontend/components/layout/mode.component';
import { InvoicesComponent } from '@gitroom/frontend/components/layout/invoices.component';
import { LanguageComponent } from '@gitroom/frontend/components/layout/language.component';
import { OrganizationSelector } from '@gitroom/frontend/components/layout/organization.selector';
import { useSets } from '@gitroom/frontend/components/launches/helpers/use.sets';

const show = (part: any, props: any = {}, state: any = {}) => {
  Object.assign(mockState, { billing: true, user: { role: 'ADMIN', orgId: 'o1', tier: {} }, ...state });
  return render(
    createElement(SWRConfig, { value: { provider: () => new Map() } }, createElement(part, props))
  );
};

describe('More menu rows', () => {
  beforeEach(() => mockOpenModal.mockReset());
  afterEach(cleanup);

  it('the streak shows its days, and nothing without a streak', () => {
    const twoDaysAgo = new Date(Date.now() - 2 * 864e5 - 1000);
    show(StreakComponent, { label: 'Posting streak' }, { user: { streakSince: twoDaysAgo } });
    expect(document.body.textContent).toBe('Posting streak3');

    cleanup();
    show(StreakComponent, { label: 'Posting streak' });
    expect(document.body.textContent).toBe('');
  });

  it('billing history opens for those who may see it', () => {
    show(InvoicesComponent, { label: 'Billing History' });
    fireEvent.click(screen.getByRole('button', { name: 'Billing History' }));
    expect(mockOpenModal).toHaveBeenCalledTimes(1);
  });

  it.each([{ billing: false }, { user: { role: 'USER' } }])('billing history is hidden for %p', (state) => {
    show(InvoicesComponent, { label: 'Billing History' }, state);

    expect(document.body.textContent).toBe('');
  });

  it('the theme switch is a button', () => {
    show(ModeComponent);
    fireEvent.click(screen.getByRole('button', { name: 'Light or dark' }));

    expect(document.body.className).toBe('light');
  });

  it('language opens the list of languages', () => {
    show(LanguageComponent, { label: 'Language' });
    fireEvent.click(screen.getByRole('button', { name: 'Change Language' }));

    expect(mockOpenModal.mock.calls[0][0].title).toBe('Change Language');
  });

  it('the organization is named and lists the others', async () => {
    show(
      OrganizationSelector,
      {},
      {
        organizations: [
          { id: 'o1', name: 'Bright Social', users: [{ role: 'ADMIN' }] },
          { id: 'o2', name: 'Second team', users: [{ role: 'USER' }] },
        ],
      }
    );

    expect(await screen.findByText('Bright Social')).toBeTruthy();
    expect(screen.getByText('Second team')).toBeTruthy();
  });

  it('a single organization needs no picker', async () => {
    const { container } = show(OrganizationSelector, {}, { organizations: [{ id: 'o1', name: 'Alone' }] });

    await waitFor(() => expect(container.textContent).toBe(''));
  });
});

it('sets are loaded once for the calendar and Create Post', async () => {
  show(() => createElement('b', null, JSON.stringify(useSets().data || null)));

  expect(await screen.findByText('[{"id":"s1"}]')).toBeTruthy();
});
