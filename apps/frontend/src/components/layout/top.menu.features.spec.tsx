/**
 * @jest-environment @happy-dom/jest-environment
 */
// The Agent page can schedule and publish, so its menu entry follows the agent flag.
import { createElement } from 'react';
import { render, screen } from '@testing-library/react';

const mockFeatures = { publicApi: false, aiAgent: false, webhooks: false, repeatPosts: false, clipping: false };

jest.mock('@gitroom/react/helpers/variable.context', () => ({
  useVariables: () => ({ isGeneral: true, billingEnabled: false }),
  useFeatures: () => mockFeatures,
}));
jest.mock('@gitroom/react/translation/get.transation.service.client', () => ({
  useT: () => (_key: string, fallback: string) => fallback,
}));
jest.mock('@gitroom/frontend/components/layout/user.context', () => ({
  useUser: () => ({ orgId: 'org1', tier: 'PRO', role: 'ADMIN' }),
}));
jest.mock('@gitroom/frontend/components/new-layout/menu-item', () => ({
  MenuItem: ({ label }: { label: string }) => createElement('span', null, label),
}));

import { TopMenu } from '@gitroom/frontend/components/layout/top.menu';

describe('top menu', () => {
  it('Agent menu hidden while the agent is off', () => {
    mockFeatures.aiAgent = false;
    render(createElement(TopMenu));

    expect(screen.queryByText('Agent')).toBeNull();
    expect(screen.getByText('Analytics')).toBeTruthy();
  });

  it('Agent menu shown while the agent is on', () => {
    mockFeatures.aiAgent = true;
    render(createElement(TopMenu));

    expect(screen.getByText('Agent')).toBeTruthy();
  });
});
