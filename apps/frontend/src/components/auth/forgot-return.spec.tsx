/**
 * @jest-environment @happy-dom/jest-environment
 */
import { createElement } from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

const mockFetch = jest.fn();
jest.mock('@gitroom/helpers/utils/custom.fetch', () => ({ useFetch: () => mockFetch }));
jest.mock('@gitroom/react/translation/get.transation.service.client', () => ({
  useT: () => (_key: string, fallback: string) => fallback,
}));
jest.mock('next/link', () => ({
  __esModule: true,
  default: ({ children, href }: any) => jest.requireActual('react').createElement('a', { href }, children),
}));

import { ForgotReturn } from '@gitroom/frontend/components/auth/forgot-return';

const reset = async (answer: boolean) => {
  mockFetch.mockResolvedValue({ json: async () => ({ reset: answer }) });
  const { container } = render(createElement(ForgotReturn, { token: 'the-token' }));
  container
    .querySelectorAll('input[type="password"]')
    .forEach((input) => fireEvent.input(input, { target: { value: 'new-password' } }));
  fireEvent.submit(container.querySelector('form')!);
  await waitFor(() => expect(mockFetch).toHaveBeenCalledTimes(1));

  return container;
};

beforeEach(() => mockFetch.mockReset());
afterEach(cleanup);

it('says the password was reset', async () => {
  const container = await reset(true);

  await waitFor(() => expect(container.textContent).toContain('successfully reset your password'));
});

it('a refused link is an error, not a success', async () => {
  await reset(false);

  expect(await screen.findByText('Your password reset link has expired. Please try again.')).toBeTruthy();
  expect(document.body.textContent).not.toContain('successfully');
});
