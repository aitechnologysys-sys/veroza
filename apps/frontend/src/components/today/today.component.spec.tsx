/**
 * @jest-environment @happy-dom/jest-environment
 */
import { createElement } from 'react';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { SWRConfig } from 'swr';

const mockState: any = {};
const mockCopy = jest.fn();
const mockToast = jest.fn();
const mockEdit = jest.fn();
const mockFetch = jest.fn();

jest.mock('copy-to-clipboard', () => ({ __esModule: true, default: (text: string) => mockCopy(text) }));
jest.mock('@gitroom/helpers/utils/custom.fetch', () => ({ useFetch: () => mockFetch }));
jest.mock('@gitroom/helpers/utils/strip.html.validation', () => ({
  stripHtmlValidation: (_type: string, html: string) => html.replace(/<[^>]+>/g, ''),
}));
jest.mock('@gitroom/react/toaster/toaster', () => ({ useToaster: () => ({ show: mockToast }) }));
jest.mock('@gitroom/react/helpers/variable.context', () => ({
  useVariables: () => ({ billingEnabled: true, disableXAnalytics: false }),
}));
jest.mock('@gitroom/react/translation/get.transation.service.client', () => ({
  useT: () => (_key: string, fallback: string) => fallback,
}));
jest.mock('@gitroom/frontend/components/layout/user.context', () => ({ useUser: () => mockState.user }));
jest.mock('@gitroom/frontend/components/new-layout/header.slot', () => ({ HeaderSlot: ({ children }: any) => children }));
jest.mock('@gitroom/frontend/components/launches/helpers/isuscitizen.utils', () => ({ isUSCitizen: () => mockState.us }));
jest.mock('@gitroom/frontend/components/launches/helpers/use.integration.list', () => ({
  useIntegrationList: () => ({ data: mockState.channels, isLoading: mockState.loading }),
}));
jest.mock('@gitroom/frontend/components/launches/calendar.context', () => {
  const { createContext, useContext } = jest.requireActual('react');
  const CalendarContext = createContext({ integrations: [] });
  return { CalendarContext, useCalendar: () => useContext(CalendarContext) };
});
jest.mock('@gitroom/frontend/components/launches/calendar', () => ({
  usePostActions: () => {
    const { reloadCalendarView, integrations } = jest
      .requireMock('@gitroom/frontend/components/launches/calendar.context')
      .useCalendar();
    return {
      editPost: (post: any) => () => {
        mockEdit(post.id, integrations.length);
        reloadCalendarView();
      },
      openApproval: () => jest.fn(),
    };
  },
}));
jest.mock('@gitroom/frontend/components/platform-analytics/render.analytics', () => ({
  AnalyticsCard: ({ item, note }: any) => `chart of ${item.label}: ${note}`,
}));

import { TodayComponent } from '@gitroom/frontend/components/today/today.component';

const at = (days: number, hour = 12) => {
  const day = new Date();
  day.setDate(day.getDate() + days);
  day.setHours(hour, 0, 0, 0);
  return day.toISOString().slice(0, 19);
};
const channel = (id: string, identifier: string, client?: string, more = {}) => ({
  id,
  name: id,
  identifier,
  type: 'social',
  disabled: false,
  customer: client ? { id: client, name: client } : null,
  ...more,
});
const post = (id: string, publishDate: string, state = 'QUEUE', approval: any = null) => ({
  id,
  group: id,
  content: `<p>${id}</p>`,
  publishDate,
  state,
  approval,
  integration: { id: 'tube', name: 'North film', providerIdentifier: 'youtube', picture: '' },
});
const asked = [
  post('Shaping a baguette', at(2), 'DRAFT', { status: 'WAITING', version: 3 }),
  post('Pre-orders are open', at(3), 'DRAFT', { status: 'CHANGES', version: 1, note: 'Saturday only?' }),
  post('Mondays', at(-9), 'DRAFT', { status: 'MISSED', version: 1, note: null }),
];

const show = (state: any = {}) => {
  Object.assign(mockState, {
    us: false,
    loading: false,
    user: { tier: { client_approvals: true } },
    channels: [
      channel('sky', 'bluesky', 'Crumb & Co'),
      channel('tube', 'youtube', 'North Studio'),
      channel('page', 'facebook', 'Crumb & Co'),
    ],
    posts: [post('Clasp', at(0)), post('Buns', at(1)), asked[0], asked[1]],
    asked,
    numbers: [
      { label: 'Followers', data: [{ total: 1, date: 'now' }] },
      { label: 'Views', data: [{ total: 1, date: 'a' }, { total: 2, date: 'b' }] },
    ],
    failing: '',
    ...state,
  });
  return render(
    createElement(
      SWRConfig,
      { value: { provider: () => new Map(), shouldRetryOnError: false, dedupingInterval: 0 } },
      createElement(TodayComponent)
    )
  );
};
const text = () => document.body.textContent!;
const panel = (title: string) => within(screen.getByRole('heading', { name: title }).closest('section')!);
const calls = (path: string) => mockFetch.mock.calls.map(([url]) => url).filter((url) => url.startsWith(path));

describe('Today', () => {
  beforeEach(() => {
    [mockCopy, mockToast, mockEdit, mockFetch].forEach((p) => p.mockReset());
    mockFetch.mockImplementation(async (url: string) => ({
      ok: !(mockState.failing && url.startsWith(mockState.failing)),
      status: 500,
      json: async () =>
        url.startsWith('/analytics')
          ? mockState.numbers
          : { posts: url.startsWith('/posts/list') ? mockState.asked : mockState.posts },
    }));
  });
  afterEach(cleanup);

  it('shows the next post that waits, and copies the link for the client', async () => {
    show();
    const hot = await waitFor(() => {
      expect(text()).toContain('Version 3');
      return panel('Waiting for a yes');
    });
    expect(hot.getByText('Shaping a baguette')).toBeTruthy();

    fireEvent.click(hot.getByText('Copy the client link'));
    expect(mockCopy.mock.calls[0][0]).toMatch(/\/p\/Shaping a baguette$/);
    expect(mockToast).toHaveBeenCalledWith('Link copied', 'success');
  });

  it('opens a post with the channels, and loads the lists again after a save', async () => {
    show();
    await screen.findByText('Open post');
    const before = calls('/posts').length;
    fireEvent.click(screen.getByText('Open post'));

    expect(mockEdit).toHaveBeenCalledWith('Shaping a baguette', 3);
    await waitFor(() => expect(calls('/posts').length).toBe(before + 2));
  });

  it('lists what goes out today, and what the client wants changed', async () => {
    show();
    await screen.findByText('Clasp');
    const today = panel('Going out today');

    expect(today.getByText('12:00')).toBeTruthy();
    expect(today.getByText('“Saturday only?”')).toBeTruthy();
    expect(today.getByText('Mondays')).toBeTruthy();
    expect(today.queryByText('Buns')).toBeNull();
    expect(panel('Next up').getByText('Buns')).toBeTruthy();
    expect(text()).toContain('Going out today: 1');
  });

  it('writes the time the American way when that is the setting', async () => {
    show({ us: true });

    expect(await screen.findByText('12:00 PM')).toBeTruthy();
  });

  it('charts the first channel with analytics, then follows the client', async () => {
    show();
    await waitFor(() => expect(text()).toContain('chart of Views: page, last 30 days'));

    fireEvent.change(screen.getByLabelText('Client'), { target: { value: 'North Studio' } });
    await waitFor(() => expect(text()).toContain('chart of Views: tube, last 30 days'));
    expect(calls('/posts?').some((url) => url.includes('customer=North+Studio'))).toBe(true);
    expect(calls('/posts/list').some((url) => url.includes('customer=North+Studio') && url.includes('state=needs-client'))).toBe(true);
  });

  it.each([
    [{ channels: [channel('sky', 'bluesky')] }, 'None of these channels has analytics yet.'],
    [{ channels: [channel('tube', 'youtube', '', { refreshNeeded: true })] }, 'None of these channels has analytics yet.'],
    [{ numbers: [] }, 'page: no numbers for the last 30 days yet.'],
    [{ failing: '/analytics' }, 'The numbers could not be loaded.'],
  ])('says why there is no chart: %#', async (state, reason) => {
    show(state);

    await waitFor(() => expect(text()).toContain(reason));
  });

  it('has words for an empty day', async () => {
    show({ posts: [], asked: [] });
    await waitFor(() => expect(text()).toContain('No post is waiting for a client.'));

    for (const words of ['Nothing goes out today.', 'Nothing planned this week yet.', 'Nothing is planned after today']) {
      expect(text()).toContain(words);
    }
    expect(text()).not.toContain('Changes to make');
  });

  it('a plan without client approvals is told where they are', async () => {
    show({ posts: [], asked: [], user: { tier: { client_approvals: false } } });
    const link = await screen.findByText('See the plans with client approvals');

    expect(link.getAttribute('href')).toBe('/billing');
  });

  it('waits for the posts with placeholders', () => {
    mockFetch.mockImplementation(() => new Promise(() => undefined));
    const { container } = show();

    expect(container.querySelectorAll('[aria-busy]')).toHaveLength(5);
    expect(text()).not.toContain('Nothing');
  });

  it('offers to try again when the posts cannot be loaded', async () => {
    show({ failing: '/posts' });
    await screen.findByText('Try again');
    mockState.failing = '';
    fireEvent.click(screen.getByText('Try again'));

    expect(await screen.findByText('Clasp')).toBeTruthy();
  });

  it('without channels it leads to the calendar', () => {
    show({ channels: [] });

    expect(screen.getByText('Add a channel in the calendar').getAttribute('href')).toBe('/launches');
    expect(calls('/posts')).toHaveLength(0);
  });

  it('one client needs no picker', async () => {
    show({ channels: [channel('tube', 'youtube', 'North Studio')] });
    await screen.findByText('Clasp');

    expect(screen.queryByLabelText('Client')).toBeNull();
  });
});
