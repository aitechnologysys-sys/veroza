/**
 * @jest-environment @happy-dom/jest-environment
 */
// Webhooks send post data to outside services and Apps lists outside apps with
// access; both tabs follow their flags. Each tab's content is stubbed.
import { createElement } from 'react';
import { render, screen } from '@testing-library/react';

const mockFeatures = { publicApi: false, aiAgent: false, webhooks: false, repeatPosts: false, clipping: false };
const stub = () => null;

jest.mock('@gitroom/react/helpers/variable.context', () => ({
  useVariables: () => ({ isGeneral: true }),
  useFeatures: () => mockFeatures,
}));
jest.mock('@gitroom/react/translation/get.transation.service.client', () => ({
  useT: () => (_key: string, fallback: string) => fallback,
}));
jest.mock('@gitroom/frontend/components/layout/user.context', () => ({
  useUser: () => ({
    role: 'ADMIN',
    tier: { current: 'PRO', webhooks: 10, autoPost: true, team_members: true, public_api: true },
  }),
}));
jest.mock('@gitroom/helpers/utils/custom.fetch', () => ({
  useFetch: () => async () => ({ json: async () => ({}) }),
}));
jest.mock('@gitroom/react/toaster/toaster', () => ({ useToaster: () => ({ show: jest.fn() }) }));
jest.mock('@gitroom/frontend/components/layout/new-modal', () => ({ useModals: () => ({ closeAll: jest.fn() }) }));
jest.mock('next/navigation', () => ({ useSearchParams: () => new URLSearchParams() }));
jest.mock('@gitroom/frontend/components/media/media.component', () => ({ showMediaBox: jest.fn() }));
jest.mock('@gitroom/frontend/components/settings/teams.component', () => ({ TeamsComponent: stub }));
jest.mock('@gitroom/frontend/components/layout/logout.component', () => ({ LogoutComponent: stub }));
jest.mock('@gitroom/frontend/components/public-api/public.component', () => ({ PublicComponent: stub }));
jest.mock('@gitroom/frontend/components/webhooks/webhooks', () => ({ Webhooks: stub }));
jest.mock('@gitroom/frontend/components/sets/sets', () => ({ Sets: stub }));
jest.mock('@gitroom/frontend/components/settings/signatures.component', () => ({ SignaturesComponent: stub }));
jest.mock('@gitroom/frontend/components/autopost/autopost', () => ({ Autopost: stub }));
jest.mock('@gitroom/frontend/components/launches/launches.component', () => ({ SVGLine: stub }));
jest.mock('@gitroom/frontend/components/settings/global.settings', () => ({ GlobalSettings: stub }));
jest.mock('@gitroom/frontend/components/settings/apps.component', () => ({ AppsComponent: stub }));
jest.mock('@gitroom/frontend/components/third-parties/third-party.component', () => ({ ThirdPartyComponent: stub }));
jest.mock('@gitroom/frontend/components/plugs/plugs', () => ({ Plugs: stub }));

import { SettingsPopup } from '@gitroom/frontend/components/layout/settings.component';

describe('settings tabs', () => {
  it('Webhooks and Apps tabs hidden while their features are off', () => {
    mockFeatures.webhooks = false;
    mockFeatures.publicApi = false;
    render(createElement(SettingsPopup));

    expect(screen.queryByText('Webhooks')).toBeNull();
    expect(screen.queryByText('Apps')).toBeNull();
    expect(screen.getByText('Auto Post')).toBeTruthy();
  });

  it('Webhooks and Apps tabs shown while their features are on', () => {
    mockFeatures.webhooks = true;
    mockFeatures.publicApi = true;
    render(createElement(SettingsPopup));

    expect(screen.getByText('Webhooks')).toBeTruthy();
    expect(screen.getByText('Apps')).toBeTruthy();
  });
});
