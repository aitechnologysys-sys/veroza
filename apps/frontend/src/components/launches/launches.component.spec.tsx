/**
 * @jest-environment @happy-dom/jest-environment
 */
// The calendar page: channel panel on the left, calendar on the right.
import { createElement } from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';

const mockState: any = {};
const mockMutate = jest.fn(async () => undefined);
const mockPass = ({ children }: any) => children;
const mockPart = (name: string) => () => jest.requireActual('react').createElement('i', null, name);
const mockNone = (): any => null;

jest.mock('next/navigation', () => ({
  useRouter: () => ({ push: jest.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));
jest.mock('react-dnd', () => ({ useDrag: () => [{}, jest.fn()], useDrop: () => [{}, jest.fn()] }));
jest.mock('@gitroom/helpers/utils/custom.fetch', () => ({ useFetch: () => jest.fn() }));
jest.mock('@gitroom/helpers/utils/use.fire.events', () => ({ useFireEvents: () => jest.fn() }));
jest.mock('@gitroom/react/toaster/toaster', () => ({ useToaster: () => ({ show: jest.fn() }) }));
jest.mock('@gitroom/react/helpers/variable.context', () => ({ useVariables: () => ({ billingEnabled: true }) }));
jest.mock('@gitroom/react/translation/get.transation.service.client', () => ({
  useT: () => (key: string, fallback?: string) => fallback || key,
}));
jest.mock('@gitroom/react/helpers/image.with.fallback', () => ({ __esModule: true, default: mockNone }));
jest.mock('@gitroom/react/helpers/safe.image', () => ({ __esModule: true, default: mockNone }));
jest.mock('@gitroom/react/form/input', () => ({ Input: mockNone }));
jest.mock('@gitroom/react/form/button', () => ({ Button: mockNone }));
jest.mock('@gitroom/frontend/components/layout/user.context', () => ({ useUser: () => mockState.user }));
jest.mock('@gitroom/frontend/components/layout/new-modal', () => ({ useModals: () => ({}) }));
jest.mock('@gitroom/frontend/components/layout/loading', () => ({ LoadingComponent: mockPart('loading') }));
jest.mock('@gitroom/frontend/components/layout/check.payment', () => ({ ChannelsAfterPayment: mockNone }));
jest.mock('@gitroom/frontend/components/onboarding/onboarding', () => ({ Onboarding: mockNone }));
jest.mock('@gitroom/frontend/components/launches/hubspot.installed', () => ({ HubspotInstalled: mockNone }));
jest.mock('@gitroom/frontend/components/launches/menu/menu', () => ({ Menu: mockNone }));
jest.mock('@gitroom/frontend/components/launches/calendar', () => ({ Calendar: mockPart('calendar') }));
jest.mock('@gitroom/frontend/components/launches/calendar.context', () => ({ CalendarWeekProvider: mockPass }));
jest.mock('@gitroom/frontend/components/launches/filters', () => ({ Filters: mockPass }));
jest.mock('@gitroom/frontend/components/launches/generator/generator', () => ({ GeneratorComponent: mockPart('generator') }));
jest.mock('@gitroom/frontend/components/launches/helpers/dnd.provider', () => ({ DNDProvider: mockPass }));
jest.mock('@gitroom/frontend/components/launches/add.provider.component', () => ({
  AddProviderButton: ({ update }: any) =>
    jest.requireActual('react').createElement('button', { onClick: update }, 'add channel'),
  CustomVariables: mockNone,
}));
jest.mock('@gitroom/frontend/components/launches/helpers/use.integration.list', () => ({
  useIntegrationList: () => ({ data: mockState.channels, isLoading: mockState.loading, mutate: mockMutate }),
}));

import { LaunchesComponent } from '@gitroom/frontend/components/launches/launches.component';

const channel = (id: string, client?: string) => ({
  id,
  name: id,
  identifier: 'youtube',
  type: 'social',
  disabled: false,
  customer: client ? { id: client, name: client } : null,
});
const show = (state: any = {}) => {
  Object.assign(mockState, {
    loading: false,
    user: { tier: { ai: true, current: 'TEAM' } },
    channels: [channel('North film', 'North Studio'), channel('Crumb film', 'Crumb & Co')],
    ...state,
  });
  return render(createElement(LaunchesComponent));
};

describe('Calendar page', () => {
  beforeEach(() => {
    document.cookie = 'collapseMenu=0';
  });
  afterEach(cleanup);

  it('lists the channels under their client, next to the calendar', () => {
    show();
    const text = document.body.textContent!;

    const order = ['Crumb & Co', 'Crumb film', 'North Studio', 'North film', 'add channel', 'calendar'].map((p) => text.indexOf(p));
    expect(order).not.toContain(-1);
    expect(order).toEqual([...order].sort((a, b) => a - b));
  });

  it('waits for the channels', () => {
    show({ loading: true });

    expect(document.body.textContent).toBe('loading');
  });

  it('without channels it offers to add one, on phones too', () => {
    show({ channels: [] });

    expect(screen.getByText('No channels yet')).toBeTruthy();
    expect(screen.getAllByText('add channel')).toHaveLength(2);
    expect(screen.queryByText('generator')).toBeNull();
  });

  it.each([0, 1])('a new channel reloads the list (button %p)', async (index) => {
    show({ channels: [] });
    mockMutate.mockClear();
    await act(async () => void fireEvent.click(screen.getAllByText('add channel')[index]));

    expect(mockMutate).toHaveBeenCalledTimes(1);
    expect(screen.getByText('calendar')).toBeTruthy();
  });

  it.each([
    [true, 1],
    [false, 0],
  ])('the AI generator follows the plan: %p', (ai, count) => {
    show({ user: { tier: { ai } } });

    expect(screen.queryAllByText('generator')).toHaveLength(count);
  });

  it('the channel panel folds', () => {
    const { container } = show();
    fireEvent.click(container.querySelector('h2')!.parentElement!.lastElementChild!);

    expect(container.querySelector('.sidebar')).toBeTruthy();
  });

  it('phones open the channels as a sheet and close it', () => {
    const { container } = show();
    const open = () => fireEvent.click(screen.getByRole('button', { name: '2' }));
    const sheet = () => container.innerHTML.includes('mobile:max-h-[80vh] mobile:rounded-t');

    open();
    expect(sheet()).toBe(true);
    fireEvent.click(container.querySelector('.bg-newBackdrop')!);
    expect(sheet()).toBe(false);

    open();
    fireEvent.click(container.querySelector('h2')!.nextElementSibling!);
    expect(sheet()).toBe(false);
  });
});
