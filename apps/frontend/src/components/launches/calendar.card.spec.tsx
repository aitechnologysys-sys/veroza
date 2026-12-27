/**
 * @jest-environment @happy-dom/jest-environment
 */
// What a calendar card offers in each state, pinned so a restyle can't drop an action.
import { createElement } from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import dayjs from 'dayjs';
import utc from 'dayjs/plugin/utc';

dayjs.extend(utc);

const future = dayjs.utc().add(2, 'day').startOf('hour');
const past = dayjs.utc().subtract(2, 'day').startOf('hour');
const mockState: any = {};
const mockOpenModal = jest.fn();
const mockFetch = jest.fn();
const mockDrag: { spec?: any } = {};
const mockStub = () => null;

jest.mock('@gitroom/react/helpers/variable.context', () => ({
  useFeatures: () => ({ repeatPosts: false }),
  useVariables: () => ({ disableXAnalytics: !!mockState.disableXAnalytics }),
}));
jest.mock('@gitroom/react/translation/get.transation.service.client', () => ({
  useT: () => (_key: string, fallback: string) => fallback,
}));
jest.mock('@gitroom/frontend/components/launches/calendar.context', () => ({
  CalendarContext: { Provider: ({ children }: any) => children },
  useNow: () => mockState.cell,
  useCalendar: () => ({
    integrations: [],
    posts: mockState.posts,
    postDates: new Map(mockState.posts.map((p: any) => [p, mockState.cell])),
    changeDate: jest.fn(),
    display: mockState.display,
    reloadCalendarView: jest.fn(),
    sets: [],
    loading: false,
    currentHour: mockState.now,
  }),
}));
jest.mock('react-dnd', () => ({
  useDrag: (spec: () => any) => {
    mockDrag.spec = spec();
    return [{ opacity: 1 }, () => undefined];
  },
  useDrop: () => [{ canDrop: false }, () => undefined],
}));
jest.mock('@gitroom/frontend/components/layout/new-modal', () => ({
  useModals: () => ({ openModal: mockOpenModal, closeAll: jest.fn(), closeById: jest.fn() }),
}));
jest.mock('@gitroom/helpers/utils/custom.fetch', () => ({ useFetch: () => mockFetch }));
jest.mock('@gitroom/frontend/components/layout/user.context', () => ({ useUser: () => mockState.user }));
jest.mock('@gitroom/react/toaster/toaster', () => ({ useToaster: () => ({ show: jest.fn() }) }));
jest.mock('@gitroom/frontend/components/launches/add.provider.component', () => ({ useAddProvider: () => jest.fn() }));
jest.mock('@gitroom/frontend/components/launches/helpers/use.existing.data', () => ({
  ExistingDataContextProvider: mockStub,
}));
jest.mock('@gitroom/frontend/components/launches/statistics', () => ({ StatisticsModal: mockStub }));
jest.mock('@gitroom/frontend/components/launches/missing-release.modal', () => ({ MissingReleaseModal: mockStub }));
jest.mock('@gitroom/frontend/components/new-launch/add.edit.modal', () => ({ AddEditModal: mockStub }));
jest.mock('@gitroom/frontend/components/approvals/approval.record', () => ({ ApprovalRecord: mockStub }));
jest.mock('@gitroom/frontend/components/launches/creation.method.badge', () => ({
  CreationMethodBadge: () => 'made with',
}));
jest.mock('@gitroom/react/helpers/safe.image', () => ({ __esModule: true, default: mockStub }));
jest.mock('@gitroom/react/helpers/delete.dialog', () => ({ deleteDialog: jest.fn(async () => true) }));

import { CalendarColumn } from '@gitroom/frontend/components/launches/calendar';

const show = (post: any = {}, setup: any = {}) => {
  const cell = setup.cell || future;
  Object.assign(mockState, {
    cell,
    now: dayjs.utc().startOf('hour'),
    display: 'week',
    user: { role: 'ADMIN' },
    disableXAnalytics: false,
    ...setup,
    posts: [
      {
        id: 'post-1',
        group: 'group-1',
        state: 'QUEUE',
        publishDate: cell.toISOString(),
        content: '<p>Spring launch</p>',
        tags: [],
        integration: { id: 'int-1', name: 'North Studio', providerIdentifier: 'youtube', picture: '/me.png' },
        ...post,
      },
    ],
  });
  return render(createElement(CalendarColumn, { getDate: cell })).container;
};
const action = (box: HTMLElement, tip: string) => box.querySelector(`[data-tooltip-content="${tip}"]`);
const settle = () => new Promise((resolve) => setTimeout(resolve));

describe('calendar card', () => {
  beforeEach(() => {
    mockOpenModal.mockReset();
    mockFetch.mockReset();
    mockFetch.mockResolvedValue({ json: async () => ({ posts: [{ publishDate: future.toISOString() }] }) });
  });
  afterEach(cleanup);

  it('a scheduled post shows its text and channel, and can be previewed, copied and deleted', () => {
    const box = show();

    expect(screen.getByText('Spring launch')).toBeTruthy();
    expect(box.querySelector('img[src="/me.png"]')).toBeTruthy();
    expect(box.querySelector('img[src="/icons/platforms/youtube.png"]')).toBeTruthy();
    expect(action(box, 'Preview Post')).toBeTruthy();
    expect(action(box, 'Duplicate Post')).toBeTruthy();
    expect(action(box, 'Delete Post')).toBeTruthy();
    expect(action(box, 'Open Post')).toBeNull();
    expect(action(box, 'Post Statistics')).toBeNull();
    expect(action(box, 'Copy Debug JSON')).toBeNull();
  });

  it('a click opens the editor with that post', async () => {
    show();
    fireEvent.click(screen.getByText('Spring launch'));
    await settle();

    expect(mockFetch).toHaveBeenCalledWith('/posts/group/group-1');
    expect(mockOpenModal.mock.calls[0][0].id).toBe('add-edit-modal');
  });

  it('the keyboard reaches the post and its actions by name', async () => {
    show();
    const names = screen.getAllByRole('button').map((p) => p.getAttribute('aria-label') || p.textContent);
    expect(names).toEqual(expect.arrayContaining(['Spring launch', 'Preview Post', 'Duplicate Post', 'Delete Post']));

    const text = screen.getByRole('button', { name: 'Spring launch' });
    expect(text.tabIndex).toBe(0);
    fireEvent.keyDown(text, { key: 'Tab' });
    fireEvent.keyDown(text, { key: 'Enter' });
    await settle();
    expect(mockOpenModal).toHaveBeenCalledTimes(1);
  });

  it('the preview opens the page the client sees', () => {
    const open = jest.spyOn(window, 'open').mockReturnValue(null);
    fireEvent.click(action(show(), 'Preview Post')!);

    expect(open).toHaveBeenCalledWith('/p/post-1?share=true', '_blank');
    open.mockRestore();
  });

  it.each([
    ['month', true],
    ['week', false],
  ])('the actions stay off the tiny phone cards of the %s: %p', (display, hidden) => {
    const bar = action(show({}, { display }), 'Delete Post')!.closest('.absolute')!;

    expect(bar.classList.contains('mobile:!hidden')).toBe(hidden);
  });

  it('delete removes the whole group and does not open the editor', async () => {
    fireEvent.click(action(show(), 'Delete Post')!);
    await settle();

    expect(mockFetch.mock.calls).toEqual([['/posts/group-1', { method: 'DELETE' }]]);
    expect(mockOpenModal).not.toHaveBeenCalled();
  });

  it('a published post has its link and its numbers', () => {
    const box = show({ state: 'PUBLISHED', releaseURL: 'https://youtu.be/a', releaseId: 'a' }, { cell: past });

    expect(action(box, 'Open Post')).toBeTruthy();
    fireEvent.click(action(box, 'Post Statistics')!);
    expect(mockOpenModal.mock.calls.map(([m]) => m.title)).toEqual(['Statistics']);
  });

  it('a published post without a known id asks which post it was', () => {
    fireEvent.click(action(show({ state: 'PUBLISHED', releaseId: 'missing' }, { cell: past }), 'Post Statistics')!);

    expect(mockOpenModal.mock.calls.map(([m]) => m.title)).toEqual(['Connect Post']);
  });

  it('no numbers for X while they are switched off', () => {
    const integration = { id: 'x1', name: 'X', providerIdentifier: 'x', picture: '' };
    const box = show({ state: 'PUBLISHED', releaseId: 'a', integration }, { cell: past, disableXAnalytics: true });

    expect(action(box, 'Post Statistics')).toBeNull();
  });

  it('a failed post says why', () => {
    expect(action(show({ state: 'ERROR', error: 'The video is too long' }), 'The video is too long')).toBeTruthy();
    cleanup();

    expect(action(show({ state: 'ERROR' }), 'An error occurred while publishing this post')).toBeTruthy();
  });

  it('a draft is called a draft, and an empty post says so', () => {
    const box = show({ state: 'DRAFT', content: '' });

    expect(box.textContent).toContain('Draft');
    expect(box.textContent).toContain('no content');
  });

  it.each([
    ['WAITING', future, 'Waiting'],
    ['WAITING', past, 'No answer'],
    ['CHANGES', future, 'Changes'],
    ['APPROVED', future, 'Approved'],
    ['MISSED', past, 'Missed'],
  ])('approval %s at %s shows "%s" and opens the client approval', (status, cell, label) => {
    show({ state: 'DRAFT', approval: { status } }, { cell });
    fireEvent.click(screen.getByText(label));

    expect(mockOpenModal.mock.calls.map(([m]) => m.id)).toEqual(['approval-record']);
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it('tags show by name, in the colour of the first one', () => {
    const box = show({
      tags: [{ tag: { name: 'Spring', color: '#112233' } }, { tag: { name: 'Sale', color: '#000000' } }],
    });

    expect(box.textContent).toContain('Spring, Sale');
    expect(box.innerHTML).toMatch(/#112233|rgb\(17, ?34, ?51\)/);
  });

  it('only a super admin can copy the debug data', () => {
    expect(action(show({}, { user: { isSuperAdmin: true } }), 'Copy Debug JSON')).toBeTruthy();
  });

  it('only support sees how a post was made', () => {
    expect(show({ creationMethod: 'WEB' }).textContent).not.toContain('made with');
    cleanup();

    expect(show({ creationMethod: 'WEB' }, { user: { impersonate: true } }).textContent).toContain('made with');
  });

  it('a card can be dragged with its post', () => {
    show({ intervalInDays: 7 });

    expect(mockDrag.spec).toMatchObject({ type: 'post', item: { id: 'post-1', interval: true } });
  });

  it('the month shows the day number and the same card', () => {
    const box = show({}, { display: 'month' });

    expect(box.textContent).toContain(String(future.date()));
    expect(action(box, 'Delete Post')).toBeTruthy();
  });
});
