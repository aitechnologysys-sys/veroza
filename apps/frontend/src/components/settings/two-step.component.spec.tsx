/**
 * @jest-environment @happy-dom/jest-environment
 */
import { createElement } from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { SWRConfig } from 'swr';

const mockPost = jest.fn();
const mockLoad = jest.fn();
const mockCopy = jest.fn((_text: string) => true);
const mockState: any = {};

jest.mock('@gitroom/helpers/utils/custom.fetch', () => ({
  useFetch: () => async (url: string, options?: any) => {
    if (!options) mockLoad();
    if (!options) return { json: async () => ({ ...mockState.status }) };
    const { status = 201, ...body } = await mockPost(url.split('/').pop(), JSON.parse(options.body));
    return { status, json: async () => body };
  },
}));
jest.mock('@gitroom/react/translation/get.transation.service.client', () => ({
  useT: () => (_key: string, fallback: string) => fallback,
}));
jest.mock('@gitroom/react/translation/translated-label', () => ({ TranslatedLabel: ({ label }: any) => label }));
jest.mock('@gitroom/frontend/components/layout/user.context', () => ({ useUser: () => mockState.user }));
jest.mock('copy-to-clipboard', () => ({ __esModule: true, default: (text: string) => mockCopy(text) }));

import TwoStepComponent from '@gitroom/frontend/components/settings/two-step.component';

const CODES = ['AAAA-BBBB-CCCC', 'DDDD-EEEE-FFFF'];

const show = (enabled: boolean, user: any = {}) => {
  mockState.status = { enabled, backupCodesLeft: enabled ? 7 : 0 };
  mockState.user = { providerName: 'LOCAL', ...user };
  return render(
    createElement(SWRConfig, { value: { provider: () => new Map() } }, createElement(TwoStepComponent))
  );
};
const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
const type = (label: string, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });

beforeEach(() => {
  mockPost.mockReset();
  mockLoad.mockClear();
  mockCopy.mockClear();
});
afterEach(cleanup);

it('turns on: password, QR code, first code, then the backup codes once', async () => {
  show(false);
  fireEvent.click(await screen.findByRole('button', { name: 'Turn on' }));
  expect(screen.getByText('Turning it on signs out your other devices.')).toBeTruthy();

  mockPost.mockResolvedValueOnce({ secret: 'ABCDEFGH', qr: 'data:image/png;base64,x' });
  type('Your password', 'secret');
  press('Continue');
  expect((await screen.findByRole('img')).getAttribute('src')).toBe('data:image/png;base64,x');
  expect(screen.getByText('ABCD EFGH')).toBeTruthy();
  expect(mockPost).toHaveBeenLastCalledWith('start', { password: 'secret' });

  mockPost.mockResolvedValueOnce({ backupCodes: CODES, othersSignedOut: true });
  type('6-digit code from the app', '123456');
  press('Continue');
  expect(await screen.findByText(CODES[0])).toBeTruthy();
  expect(mockPost).toHaveBeenLastCalledWith('enable', { code: '123456' });
  expect(screen.queryByRole('img')).toBeNull();
  expect(document.activeElement).toBe(screen.getByRole('status'));
  expect(screen.queryByRole('alert')).toBeNull();
  expect(screen.queryByText('Turning it on signs out your other devices.')).toBeNull();
  // a request with an ended login would leave the page, and the codes with it
  expect(mockLoad).toHaveBeenCalledTimes(1);

  press('Copy');
  expect(mockCopy).toHaveBeenCalledWith(CODES.join('\n'));
  expect(screen.getByRole('button', { name: 'Copied' })).toBeTruthy();

  press('I have saved them');
  expect(screen.queryByText(CODES[0])).toBeNull();
  expect(await screen.findByText('Backup codes left: 2')).toBeTruthy();
});

it('still shows the backup codes when the other devices could not be signed out', async () => {
  show(false);
  fireEvent.click(await screen.findByRole('button', { name: 'Turn on' }));
  mockPost.mockResolvedValueOnce({ secret: 'ABCDEFGH', qr: 'data:image/png;base64,x' });
  type('Your password', 'secret');
  press('Continue');
  await screen.findByRole('img');
  mockPost.mockResolvedValueOnce({ backupCodes: CODES, othersSignedOut: false });
  type('6-digit code from the app', '123456');
  press('Continue');

  expect(await screen.findByText(CODES[0])).toBeTruthy();
  expect(screen.getByRole('alert').textContent).toBe('Could not sign out everywhere, please try again');
});

it('makes new backup codes', async () => {
  show(true);
  fireEvent.click(await screen.findByRole('button', { name: 'New backup codes' }));
  mockPost.mockResolvedValueOnce({ backupCodes: CODES });
  const field = screen.getByLabelText('Code from the app, or a backup code');
  // a backup code has letters, so no digits-only keyboard and no hidden text
  expect([field.getAttribute('type'), field.getAttribute('inputmode')]).toEqual([null, null]);
  type('Code from the app, or a backup code', 'AAAA-BBBB-CCCC');
  press('Continue');

  expect(await screen.findByText(CODES[1])).toBeTruthy();
  expect(mockPost).toHaveBeenLastCalledWith('backup-codes', { code: 'AAAA-BBBB-CCCC' });
});

it('turns off', async () => {
  show(true);
  fireEvent.click(await screen.findByRole('button', { name: 'Turn off' }));
  mockPost.mockResolvedValueOnce({ enabled: false });
  mockState.status = { enabled: false, backupCodesLeft: 0 };
  type('Code from the app, or a backup code', '123456');
  press('Turn off');

  expect(await screen.findByRole('button', { name: 'Turn on' })).toBeTruthy();
  expect(mockPost).toHaveBeenLastCalledWith('disable', { code: '123456' });
});

it.each([
  [
    'Turn off',
    { status: 400, message: 'two_step_wrong_code' },
    'That code is not right, or was already used. Wait for the next one and try again.',
  ],
  ['New backup codes', { status: 429, message: 'x' }, 'Too many tries. Wait an hour, then try again.'],
  ['Turn off', null, 'Something went wrong. Try again.'],
])('%s: a problem is shown and nothing changes (%#)', async (action, response, message) => {
  show(true);
  fireEvent.click(await screen.findByRole('button', { name: action }));
  if (response) mockPost.mockResolvedValueOnce(response);
  else mockPost.mockRejectedValueOnce(new Error('offline'));
  type('Code from the app, or a backup code', 'nope');
  fireEvent.submit(screen.getByLabelText('Code from the app, or a backup code').closest('form')!);

  await waitFor(() => expect(screen.getByRole('alert').textContent).toBe(message));
  press('Cancel');
  expect(screen.getByRole('button', { name: 'Turn off' })).toBeTruthy();
});

it('shows that it is off when it was turned off in another tab', async () => {
  show(true);
  fireEvent.click(await screen.findByRole('button', { name: 'New backup codes' }));
  mockPost.mockResolvedValueOnce({ status: 400, message: 'two_step_expired' });
  mockState.status = { enabled: false, backupCodesLeft: 0 };
  type('Code from the app, or a backup code', '123456');
  press('Continue');

  expect(await screen.findByRole('button', { name: 'Turn on' })).toBeTruthy();
});

it.each([
  ['a wrong password', 'start', 'two_step_wrong_password', 'That password is not right.'],
])('%s does not show a QR code', async (_name, _path, problem, message) => {
  show(false);
  fireEvent.click(await screen.findByRole('button', { name: 'Turn on' }));
  mockPost.mockResolvedValueOnce({ status: 400, message: problem });
  type('Your password', 'nope');
  press('Continue');

  await waitFor(() => expect(screen.getByRole('alert').textContent).toBe(message));
  expect(screen.queryByRole('img')).toBeNull();
});

it.each([{ providerName: 'GOOGLE' }, { impersonate: true }])('is not shown for %p', async (user) => {
  const { container } = show(false, user);
  await new Promise((done) => setTimeout(done, 20));

  expect(container.textContent).toBe('');
});
