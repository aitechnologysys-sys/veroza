/**
 * @jest-environment @happy-dom/jest-environment
 */
// Who sees which menu item, by role, plan and billing.
import { createElement } from 'react';
import { cleanup, render, screen } from '@testing-library/react';

const mockState: any = {};

jest.mock('@gitroom/react/helpers/variable.context', () => ({
  useVariables: () => ({ isGeneral: true, billingEnabled: mockState.billing }),
  useFeatures: () => ({ aiAgent: false }),
}));
jest.mock('@gitroom/react/translation/get.transation.service.client', () => ({
  useT: () => (_key: string, fallback: string) => fallback,
}));
jest.mock('@gitroom/frontend/components/layout/user.context', () => ({ useUser: () => mockState.user }));
jest.mock('next/navigation', () => ({ usePathname: () => mockState.path }));
jest.mock('next/link', () => ({
  __esModule: true,
  default: ({ href, title }: any) => {
    const { createElement: h } = jest.requireActual('react');
    return h('a', { href, title }, title);
  },
}));

import { TopMenu } from '@gitroom/frontend/components/layout/top.menu';
import { Title } from '@gitroom/frontend/components/layout/title';

const pages = ['/today', '/launches', '/analytics', '/media'];

describe('menu by role and plan', () => {
  afterEach(cleanup);

  it.each([
    ['an admin sees everything', { role: 'ADMIN' }, true, [...pages, '/billing', '/settings']],
    ['a member has no billing', { role: 'USER' }, true, [...pages, '/settings']],
    ['no billing item while billing is off', { role: 'ADMIN' }, false, [...pages, '/settings']],
    ['no billing item on a lifetime plan', { role: 'ADMIN', isLifetime: true }, true, [...pages, '/settings']],
    ['the free plan sees only billing and settings', { role: 'ADMIN', tier: 'FREE' }, true, ['/billing', '/settings']],
  ])('%s', (_name, user, billing, expected) => {
    Object.assign(mockState, { billing, path: '/launches', user: { orgId: 'org1', tier: 'PRO', ...user } });
    render(createElement(TopMenu));

    expect(screen.queryAllByRole('link').map((a) => a.getAttribute('href'))).toEqual(expected);
  });

  it.each([
    ['/today', 'Today'],
    ['/launches', 'Calendar'],
    ['/analytics', 'Analytics'],
    ['/settings', 'Settings'],
  ])('the title of %s is %s', (path, title) => {
    mockState.path = path;
    render(createElement(Title));

    expect(screen.getByRole('heading').textContent).toBe(title);
  });
});
