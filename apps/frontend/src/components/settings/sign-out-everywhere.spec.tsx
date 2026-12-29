/**
 * @jest-environment @happy-dom/jest-environment
 */
import { createElement } from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

const mockFetch = jest.fn();
const mockDialog = jest.fn();
const mockToast = jest.fn();
const mockSetCookie = jest.fn();
let mockSecured = true;

jest.mock('@gitroom/helpers/utils/custom.fetch', () => ({ useFetch: () => mockFetch }));
jest.mock('@gitroom/react/helpers/delete.dialog', () => ({ deleteDialog: (...args: any[]) => mockDialog(...args) }));
jest.mock('@gitroom/react/toaster/toaster', () => ({ useToaster: () => ({ show: mockToast }) }));
jest.mock('@gitroom/react/helpers/variable.context', () => ({ useVariables: () => ({ isSecured: mockSecured }) }));
jest.mock('@gitroom/frontend/components/layout/layout.context', () => ({
  setCookie: (...args: any[]) => mockSetCookie(...args),
}));
jest.mock('@gitroom/react/translation/get.transation.service.client', () => ({
  useT: () => (_key: string, fallback: string) => fallback,
}));

import SignOutEverywhereComponent from '@gitroom/frontend/components/settings/sign-out-everywhere.component';

const press = () => {
  render(createElement(SignOutEverywhereComponent));
  fireEvent.click(screen.getByRole('button', { name: 'Sign out everywhere' }));
};

beforeEach(() => {
  jest.clearAllMocks();
  mockSecured = true;
  mockFetch.mockResolvedValue({ ok: true });
  window.location.href = 'http://localhost/settings';
});
afterEach(cleanup);

it('asks first, and does nothing on cancel', async () => {
  mockDialog.mockResolvedValue(false);
  press();

  await waitFor(() => expect(mockDialog).toHaveBeenCalledTimes(1));
  expect(mockFetch).not.toHaveBeenCalled();
});

it.each([true, false])('signs out everywhere (secured: %s)', async (secured) => {
  mockSecured = secured;
  mockDialog.mockResolvedValue(true);
  press();

  await waitFor(() => expect(mockFetch).toHaveBeenCalledWith('/user/logout-everywhere', { method: 'POST' }));
  await waitFor(() => expect(mockSetCookie).toHaveBeenCalledTimes(secured ? 0 : 1));
  expect(mockToast).not.toHaveBeenCalled();
});

it('says so when it did not work', async () => {
  mockDialog.mockResolvedValue(true);
  mockFetch.mockResolvedValue({ ok: false });
  press();

  await waitFor(() => expect(mockToast).toHaveBeenCalledWith('Could not sign out everywhere, please try again', 'warning'));
});
