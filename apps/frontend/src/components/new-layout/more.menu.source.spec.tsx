/**
 * @jest-environment @happy-dom/jest-environment
 */
// The licence (AGPL) asks us to offer the source to everyone who uses the app.
import { createElement } from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';

const mockNone = (): any => null;

jest.mock('@gitroom/react/translation/get.transation.service.client', () => ({
  useT: () => (_key: string, fallback: string) => fallback,
}));
jest.mock('@gitroom/frontend/components/layout/mode.component', () => ({ __esModule: true, default: mockNone }));
jest.mock('@gitroom/frontend/components/layout/streak.component', () => ({ StreakComponent: mockNone }));
jest.mock('@gitroom/frontend/components/layout/invoices.component', () => ({ InvoicesComponent: mockNone }));
jest.mock('@gitroom/frontend/components/layout/language.component', () => ({ LanguageComponent: mockNone }));
jest.mock('@gitroom/frontend/components/layout/chrome.extension.component', () => ({ ChromeExtensionComponent: mockNone }));
jest.mock('@gitroom/frontend/components/new-layout/sentry.feedback.component', () => ({ AttachToFeedbackIcon: mockNone }));

import { MoreMenu } from '@gitroom/frontend/components/new-layout/more.menu';

afterEach(cleanup);

it('the More menu links to our source code, in a new tab', () => {
  render(createElement(MoreMenu));
  fireEvent.click(screen.getByRole('button', { name: 'More options' }));

  const link = screen.getByRole('link', { name: 'Source code' });
  expect(link.getAttribute('href')).toBe('https://github.com/aitechnologysys-sys/veroza');
  expect(link.getAttribute('target')).toBe('_blank');
  expect(link.getAttribute('rel')).toContain('noopener');
});
