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
  useVariables: () => ({ billingEnabled: mockState.billing, disableXAnalytics: false }),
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
  const { newDayjs } = jest.requireActual('@gitroom/frontend/components/layout/set.timezone');
  return {
    CalendarContext,
    useCalendar: () => useContext(CalendarContext),
    useNow: () => mockState.now || newDayjs(),
  };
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
  withDays: (metrics: any[]) => metrics.map((p) => ({ ...p, data: p.data || [] })),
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
  post('Shaping a baguette', at(2), 'DRAFT', { status: 'WAITING', version: 3, token: 'secret' }),
  post('Pre-orders are open', at(3), 'DRAFT', { status: 'CHANGES', version: 1, note: 'Saturday only?' }),
  post('Mondays', at(-9), 'DRAFT', { status: 'MISSED', version: 1, note: null }),
];

const show = (state: any = {}) => {
  Object.assign(mockState, {
    us: false,
    billing: true,
    loading: false,
    now: undefined,
    pages: 1,
    user: { role: 'ADMIN', tier: { client_approvals: true } },
    channels: [
      channel('sky', 'bluesky', 'Crumb & Co'),
      channel('tube', 'youtube', 'North Studio'),
      channel('page', 'facebook', 'Crumb & Co'),
    ],
    posts: [post('Clasp', at(0)), post('Buns', at(1)), asked[0], asked[1]],
    asked,
    numbers: [
      { label: 'Followers', data: [{ total: 1, date: 'now' }] },
      { label: 'Reach' },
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
          : url.startsWith('/posts/list')
          ? {
              // only the last page has the posts
              posts: url.endsWith(`page=${mockState.pages - 1}`) ? mockState.asked : [],
              hasMore: !url.endsWith(`page=${mockState.pages - 1}`),
            }
          : { posts: mockState.posts },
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
    expect(mockCopy.mock.calls[0][0]).toMatch(/\/p\/Shaping a baguette\?token=secret$/);
    expect(mockToast).toHaveBeenCalledWith('Link copied to clipboard', 'success');
  });

  it('steps through every post that waits, and stays in range when one is answered', async () => {
    const second = post('Rye week', at(4), 'DRAFT', { status: 'WAITING', version: 1 });
    show({ asked: [...asked, second] });
    await screen.findByText('1 / 2');
    const button = (name: string) => screen.getByRole('button', { name }) as HTMLButtonElement;
    expect(button('Previous').disabled).toBe(true);

    fireEvent.click(button('Next'));
    expect(screen.getByText('2 / 2')).toBeTruthy();
    expect(button('Next').disabled).toBe(true);
    fireEvent.click(screen.getByText('Copy the client link'));
    expect(mockCopy.mock.calls[0][0]).toMatch(/\/p\/Rye week$/);

    // the client answers the second one while the page is open
    mockState.asked = asked;
    fireEvent.click(screen.getByText('Open post'));
    await waitFor(() => expect(screen.queryByText('2 / 2')).toBeNull());
    expect(panel('Waiting for a yes').getByText('Shaping a baguette')).toBeTruthy();
  });

  it('steps back again', async () => {
    show({ asked: [...asked, post('Rye week', at(4), 'DRAFT', { status: 'WAITING', version: 1 })] });
    await screen.findByText('1 / 2');
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    fireEvent.click(screen.getByRole('button', { name: 'Previous' }));

    expect(screen.getByText('1 / 2')).toBeTruthy();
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

  it.each([
    ['ERROR', 'CHANGES', 'Did not go out, the client had not said yes.'],
    ['DRAFT', 'SAVING', 'The last save did not finish.'],
  ])('a post in %s with %s says what the team has to do', async (state, status, words) => {
    const note = status === 'CHANGES' ? 'Saturday only?' : null;
    show({ posts: [], asked: [post('Stuck', at(2), state, { status, version: 1, note })] });
    await screen.findByText('Stuck');
    const row = within(screen.getByText('Stuck').closest('li')!);

    expect(row.getByText(new RegExp(words))).toBeTruthy();
    expect(row.getByText('Error').getAttribute('data-tooltip-content')).toContain(words);
    expect(row.queryByText('“Saturday only?”') !== null).toBe(!!note);
    expect(screen.queryByText('Copy the client link')).toBeNull();
  });

  it('tells a screen reader the statuses of each day', async () => {
    const { newDayjs } = jest.requireActual('@gitroom/frontend/components/layout/set.timezone');
    show({ posts: [post('a', at(0)), post('b', at(0)), post('c', at(0), 'PUBLISHED')] });
    await screen.findByText('a');
    const days = screen.getAllByRole('listitem').map((p) => p.getAttribute('aria-label')).filter(Boolean);

    expect(days).toHaveLength(7);
    expect(days).toContain(`${newDayjs().format('dddd D MMMM')}: Scheduled 2, Published 1`);
    expect(days.filter((label) => label!.endsWith(': 0'))).toHaveLength(6);
  });

  it.each([
    ['a plan without approvals', true, false, false, false],
    ['the same plan while a post still waits', true, false, true, true],
    ['a plan with approvals', true, true, false, true],
    ['billing off', false, false, false, true],
  ])('counts the waiting posts at the top: %s', async (_name, billing, client_approvals, waits, shown) => {
    show({ billing, asked: waits ? asked : [], user: { role: 'ADMIN', tier: { client_approvals } } });
    await screen.findByText('Clasp');

    expect(text().includes(`Waiting for a client: ${waits ? 1 : 0}`)).toBe(shown);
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

    for (const words of ['Nothing goes out today.', 'Nothing planned this week yet.', 'Nothing is scheduled after today']) {
      expect(text()).toContain(words);
    }
    expect(text()).not.toContain('Needs you');
  });

  it('a plan without client approvals is told where they are', async () => {
    show({ posts: [], asked: [], user: { role: 'ADMIN', tier: { client_approvals: false } } });
    const link = await screen.findByText('See the plans with client approvals');

    expect(link.getAttribute('href')).toBe('/billing');
  });

  it('a teammate without billing gets no link to the plans', async () => {
    show({ posts: [], asked: [], user: { role: 'USER', tier: { client_approvals: false } } });
    await waitFor(() => expect(text()).toContain('get a clear yes'));

    expect(screen.queryByText('See the plans with client approvals')).toBeNull();
  });

  it('finds the next waiting post behind a full page of old ones', async () => {
    show({ pages: 3 });

    await screen.findByText('Copy the client link');
    expect(panel('Waiting for a yes').getByText('Shaping a baguette')).toBeTruthy();
    expect(calls('/posts/list')).toHaveLength(3);
  });

  it('a post with only a picture is still named', async () => {
    show({ posts: [{ ...post('picture', at(0)), content: '' }], asked: [{ ...asked[0], content: '' }] });
    await waitFor(() => expect(panel('Going out today').getByText('no content')).toBeTruthy());

    expect(panel('Waiting for a yes').getByText('no content')).toBeTruthy();
  });

  it('moves on when the day changes while the page is open', async () => {
    const { newDayjs } = jest.requireActual('@gitroom/frontend/components/layout/set.timezone');
    show();
    await screen.findByText('Clasp');
    cleanup();
    show({ now: newDayjs().add(1, 'day') });
    await waitFor(() => expect(panel('Going out today').getByText('Buns')).toBeTruthy());

    expect(panel('Going out today').queryByText('Clasp')).toBeNull();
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
