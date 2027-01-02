/**
 * @jest-environment @happy-dom/jest-environment
 */
// Signing in: exactly as before without two-step, and a code step with it.
import { createElement } from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

const mockFetch = jest.fn();
const mockNone = (): any => null;

jest.mock('@prisma/client', () => ({ Provider: {} }), { virtual: true });
jest.mock('@gitroom/helpers/utils/custom.fetch', () => ({ useFetch: () => mockFetch }));
jest.mock('@gitroom/react/translation/get.transation.service.client', () => ({
  useT: () => (_key: string, fallback: string) => fallback,
}));
jest.mock('@gitroom/react/translation/translated-label', () => ({ TranslatedLabel: ({ label }: any) => label }));
jest.mock('@gitroom/react/helpers/variable.context', () => ({ useVariables: () => ({ isGeneral: true }) }));
jest.mock('@gitroom/frontend/components/auth/providers/github.provider', () => ({ GithubProvider: mockNone }));
jest.mock('@gitroom/frontend/components/auth/providers/oauth.provider', () => ({ OauthProvider: mockNone }));
jest.mock('@gitroom/frontend/components/auth/providers/google.provider', () => ({ GoogleProvider: mockNone }));
jest.mock('@gitroom/frontend/components/auth/providers/apple.provider', () => ({ AppleProvider: mockNone }));
jest.mock('@gitroom/frontend/components/auth/providers/wallet.provider', () => ({ __esModule: true, default: mockNone }));

import { Login } from '@gitroom/frontend/components/auth/login';

const answer = (status: number, body: any) => ({
  status,
  json: async () => body,
  text: async () => String(body),
});

const signIn = async () => {
  render(createElement(Login));
  fireEvent.input(screen.getByPlaceholderText('Email Address'), { target: { value: 'dana@studio.com' } });
  fireEvent.input(screen.getByPlaceholderText('Password'), { target: { value: 'secret' } });
  fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
  await waitFor(() => expect(mockFetch).toHaveBeenCalled());
};

const typeCode = (code: string) => {
  fireEvent.change(screen.getByLabelText('Code'), { target: { value: code } });
  fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
};

beforeEach(() => mockFetch.mockReset());
afterEach(cleanup);

it('without two-step there is no code step', async () => {
  mockFetch.mockResolvedValue(answer(200, { login: true }));
  await signIn();

  await waitFor(() => expect(screen.getByRole('button', { name: 'Sign in' }).className).not.toContain('opacity-50'));
  expect(screen.queryByLabelText('Code')).toBeNull();
  expect(mockFetch).toHaveBeenCalledTimes(1);
});

it('a wrong password still shows its message', async () => {
  mockFetch.mockResolvedValue(answer(400, 'Invalid user name or password'));
  await signIn();

  expect(await screen.findByText('Invalid user name or password')).toBeTruthy();
});

it('with two-step it asks for the code and sends it with the challenge', async () => {
  mockFetch.mockResolvedValueOnce(answer(200, { twoStep: 'the-challenge' }));
  await signIn();
  expect(await screen.findByText('Enter your code')).toBeTruthy();

  mockFetch.mockResolvedValueOnce(answer(200, { login: true }));
  typeCode('123456');

  await waitFor(() => expect(mockFetch).toHaveBeenCalledTimes(2));
  expect(mockFetch.mock.calls[1][0]).toBe('/auth/login/code');
  expect(JSON.parse(mockFetch.mock.calls[1][1].body)).toEqual({ challenge: 'the-challenge', code: '123456' });
});

it.each([
  [answer(400, 'two_step_wrong_code'), 'That code is not right, or was already used. Wait for the next one and try again.'],
  [answer(429, ''), 'Too many tries. Wait an hour, then try again.'],
  [answer(400, 'two_step_expired'), 'This took too long. Sign in again.'],
  [answer(500, 'oops'), 'Something went wrong. Try again.'],
  [null, 'Something went wrong. Try again.'],
])('says what is wrong with the code (%#)', async (response, message) => {
  mockFetch.mockResolvedValueOnce(answer(200, { twoStep: 'the-challenge' }));
  await signIn();
  await screen.findByText('Enter your code');

  if (response) mockFetch.mockResolvedValueOnce(response);
  else mockFetch.mockRejectedValueOnce(new Error('offline'));
  typeCode('000000');

  await waitFor(() => expect(screen.getByRole('alert').textContent).toBe(message));
  expect(screen.getByLabelText('Code').getAttribute('aria-invalid')).toBe('true');
});

it('goes back to the password', async () => {
  mockFetch.mockResolvedValueOnce(answer(200, { twoStep: 'the-challenge' }));
  await signIn();
  fireEvent.click(await screen.findByText('Back to sign in'));

  expect(screen.getByPlaceholderText('Password')).toBeTruthy();
});
