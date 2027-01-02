/**
 * @jest-environment @happy-dom/jest-environment
 */
import { createElement } from 'react';
import { render, screen } from '@testing-library/react';

const mockPart = (name: string) => ({
  __esModule: true,
  default: () => jest.requireActual('react').createElement('i', { 'data-testid': name }),
});
jest.mock('next/dynamic', () => ({ __esModule: true, default: () => (): null => null }));
jest.mock('@gitroom/react/translation/get.transation.service.client', () => ({
  useT: () => (_key: string, fallback: string) => fallback,
}));
jest.mock('@gitroom/frontend/components/settings/authentication.component', () => mockPart('method'));
jest.mock('@gitroom/frontend/components/settings/two-step.component', () => mockPart('two-step'));
jest.mock('@gitroom/frontend/components/settings/email-notifications.component', () => mockPart('emails'));
jest.mock('@gitroom/frontend/components/settings/shortlink-preference.component', () => mockPart('links'));
jest.mock('@gitroom/frontend/components/settings/sign-out-everywhere.component', () => mockPart('sign-out'));
jest.mock('@gitroom/frontend/components/settings/delete-account.component', () => mockPart('delete'));

import { GlobalSettings } from '@gitroom/frontend/components/settings/global.settings';

it('has every section, with deleting the account last', () => {
  render(createElement(GlobalSettings));

  expect(screen.getAllByTestId(/./).map((part) => part.dataset.testid)).toEqual([
    'method',
    'two-step',
    'emails',
    'links',
    'sign-out',
    'delete',
  ]);
});
