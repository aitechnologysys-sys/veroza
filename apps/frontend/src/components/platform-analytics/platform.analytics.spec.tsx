/**
 * @jest-environment @happy-dom/jest-environment
 */
import { createElement } from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { SWRConfig } from 'swr';

const mockState: any = {};
const mockToast = jest.fn();
const mockPush = jest.fn();

jest.mock('@gitroom/helpers/utils/custom.fetch', () => ({
  useFetch: () => async () => ({ json: async () => ({ integrations: mockState.channels }) }),
}));
jest.mock('next/navigation', () => ({ useRouter: () => ({ push: mockPush }) }));
jest.mock('@gitroom/react/toaster/toaster', () => ({ useToaster: () => ({ show: mockToast }) }));
jest.mock('@gitroom/react/translation/get.transation.service.client', () => ({
  useT: () => (key: string, fallback?: string) => fallback || key,
}));
jest.mock('@gitroom/react/helpers/variable.context', () => ({
  useVariables: () => ({ disableXAnalytics: mockState.noX }),
}));
jest.mock('@gitroom/react/helpers/image.with.fallback', () => ({ __esModule: true, default: (): any => null }));
jest.mock('@gitroom/react/helpers/safe.image', () => ({ __esModule: true, default: (): any => null }));
jest.mock('@gitroom/react/form/button', () => ({
  Button: ({ children, onClick }: any) => jest.requireActual('react').createElement('button', { onClick }, children),
}));
jest.mock('@gitroom/frontend/components/new-layout/header.slot', () => ({ HeaderSlot: ({ children }: any) => children }));
jest.mock('@gitroom/frontend/components/layout/loading', () => ({ LoadingComponent: () => 'loading' }));
jest.mock('@gitroom/frontend/components/platform-analytics/render.analytics', () => ({
  RenderAnalytics: ({ integration, date }: any) => `numbers of ${integration.id} for ${date} days`,
}));

import { PlatformAnalytics } from '@gitroom/frontend/components/platform-analytics/platform.analytics';

const channel = (id: string, identifier: string, client?: string, more = {}) => ({
  id,
  name: id,
  identifier,
  type: 'social',
  disabled: false,
  customer: client ? { id: client, name: client } : null,
  ...more,
});
const show = (state: any = {}) => {
  Object.assign(mockState, {
    noX: false,
    channels: [
      channel('tube', 'youtube', 'North Studio'),
      channel('page', 'facebook', 'Crumb & Co'),
      channel('clips', 'tiktok', 'Crumb & Co'),
      channel('sky', 'bluesky', 'Crumb & Co'),
      channel('mine', 'x'),
    ],
    ...state,
  });
  return render(
    createElement(SWRConfig, { value: { provider: () => new Map() } }, createElement(PlatformAnalytics))
  );
};
const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
const text = () => document.body.textContent;

describe('Analytics page', () => {
  beforeEach(() => {
    mockToast.mockReset();
    mockPush.mockReset();
    document.cookie = 'collapseMenu=0';
  });
  afterEach(cleanup);

  it('groups the channels by client and leaves out those without analytics', async () => {
    show();
    await screen.findByText('North Studio');

    const names = screen.getAllByRole('button').map((p) => p.getAttribute('aria-label')).filter(Boolean);
    expect(names).toEqual(['Collapse channels', 'mine', 'page', 'clips', 'tube']);
    expect(screen.queryByLabelText('sky')).toBeNull();
  });

  it('opens the first channel in the list', async () => {
    show();

    await waitFor(() => expect(text()).toContain('numbers of mine for 7 days'));
  });

  it('opens the first channel that is still connected', async () => {
    show({
      channels: [
        channel('lost', 'facebook', 'A client', { refreshNeeded: true }),
        channel('tube', 'youtube', 'B client'),
      ],
    });

    await waitFor(() => expect(text()).toContain('numbers of tube for 7 days'));
  });

  it('shows a channel for 7 days, then what is picked', async () => {
    show();
    await screen.findByText('North Studio');
    press('page');
    await waitFor(() => expect(text()).toContain('numbers of page for 7 days'));
    expect(screen.getByRole('button', { name: 'page' }).getAttribute('aria-pressed')).toBe('true');

    press('90 Days');
    expect(text()).toContain('numbers of page for 90 days');
    expect(text()).toContain('page, 90 Days');

    press('tube');
    await waitFor(() => expect(text()).toContain('numbers of tube for 90 days'));
  });

  it('falls back to 7 days on a channel that has no 90', async () => {
    show();
    await screen.findByText('North Studio');
    press('90 Days');
    press('clips');

    await waitFor(() => expect(text()).toContain('numbers of clips for 7 days'));
    expect(screen.queryByRole('button', { name: '90 Days' })).toBeNull();
  });

  it('a disconnected channel says what to do and stays closed', async () => {
    show({
      channels: [
        channel('page', 'facebook'),
        channel('lost', 'youtube', '', { refreshNeeded: true, disabled: true }),
      ],
    });
    await screen.findByLabelText('lost');
    press('lost');

    expect(mockToast).toHaveBeenCalledWith('Please refresh the integration from the calendar', 'warning');
    expect(text()).toContain('numbers of page');
  });

  it('the panel folds and opens again', async () => {
    const { container } = show();
    await screen.findByText('North Studio');
    press('Collapse channels');
    expect(container.querySelector('.sidebar')).toBeTruthy();
    press('Collapse channels');
    expect(container.querySelector('.sidebar')).toBeNull();
  });

  it('without a channel it sends you to the calendar to add one', async () => {
    show({ noX: true, channels: [channel('mine', 'x'), channel('sky', 'bluesky')] });
    await screen.findByText(/Can't show analytics yet/);
    fireEvent.click(screen.getByRole('button'));

    expect(mockPush).toHaveBeenCalledWith('/launches');
  });
});
