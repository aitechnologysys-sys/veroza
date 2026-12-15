/**
 * @jest-environment @happy-dom/jest-environment
 */
// Repeat posts are off for YouTube verification (features/youtube-automation-off):
// the calendar must not call a post recurring, and a stopped repeat links to its
// published copy like any other post. Drag and drop is stubbed.
import { createElement } from 'react';
import { render, screen } from '@testing-library/react';
import dayjs from 'dayjs';
import utc from 'dayjs/plugin/utc';

dayjs.extend(utc);

const mockFeatures = { publicApi: false, aiAgent: false, webhooks: false, repeatPosts: false, clipping: false };
const mockOpenModal = jest.fn();
const mockDrop: { spec?: any } = {};
const stub = () => null;

const publishedRepeat = {
  id: 'post-1',
  state: 'PUBLISHED',
  intervalInDays: 7,
  publishDate: '2026-12-01T10:00:00Z',
  releaseURL: 'https://youtube.com/watch?v=abc',
  releaseId: 'abc',
  content: 'Weekly video',
  tags: [],
  integration: { id: 'int-1', name: 'My channel', providerIdentifier: 'youtube', picture: '' },
};
const cell = dayjs.utc('2026-12-01T10:00:00Z');

jest.mock('@gitroom/react/helpers/variable.context', () => ({
  useFeatures: () => mockFeatures,
  useVariables: () => ({ disableXAnalytics: false }),
}));
jest.mock('@gitroom/react/translation/get.transation.service.client', () => ({
  useT: () => (_key: string, fallback: string) => fallback,
}));
jest.mock('@gitroom/frontend/components/launches/calendar.context', () => ({
  CalendarContext: { Provider: ({ children }: any) => children },
  useNow: () => cell,
  useCalendar: () => ({
    integrations: [],
    posts: [publishedRepeat],
    postDates: new Map([[publishedRepeat, cell]]),
    changeDate: jest.fn(),
    display: 'week',
    reloadCalendarView: jest.fn(),
    sets: [],
    signature: undefined,
    loading: false,
    currentHour: cell.subtract(1, 'day'),
  }),
}));
jest.mock('react-dnd', () => ({
  useDrag: () => [{ opacity: 1 }, () => undefined],
  useDrop: (spec: () => any) => {
    mockDrop.spec = spec();
    return [{ canDrop: false }, () => undefined];
  },
}));
jest.mock('@gitroom/frontend/components/layout/new-modal', () => ({
  useModals: () => ({ openModal: mockOpenModal, closeAll: jest.fn() }),
}));
jest.mock('@gitroom/helpers/utils/custom.fetch', () => ({ useFetch: () => jest.fn() }));
jest.mock('@gitroom/frontend/components/layout/user.context', () => ({ useUser: () => ({ role: 'ADMIN' }) }));
jest.mock('@gitroom/react/toaster/toaster', () => ({ useToaster: () => ({ show: jest.fn() }) }));
jest.mock('@gitroom/frontend/components/launches/add.provider.component', () => ({ useAddProvider: () => jest.fn() }));
jest.mock('@gitroom/frontend/components/launches/helpers/use.existing.data', () => ({
  ExistingDataContextProvider: stub,
}));
jest.mock('@gitroom/frontend/components/launches/statistics', () => ({ StatisticsModal: stub }));
jest.mock('@gitroom/frontend/components/launches/missing-release.modal', () => ({ MissingReleaseModal: stub }));
jest.mock('@gitroom/frontend/components/new-launch/add.edit.modal', () => ({ AddEditModal: stub }));
jest.mock('@gitroom/frontend/components/launches/creation.method.badge', () => ({ CreationMethodBadge: stub }));
jest.mock('@gitroom/react/helpers/safe.image', () => ({ __esModule: true, default: stub }));
jest.mock('@gitroom/react/helpers/delete.dialog', () => ({ deleteDialog: jest.fn() }));

import { CalendarColumn } from '@gitroom/frontend/components/launches/calendar';

const renderColumn = () => render(createElement(CalendarColumn, { getDate: cell }));

// the warning shown when a published post is dropped on another hour
const dropWarning = async () => {
  mockOpenModal.mockReset();
  void mockDrop.spec.drop({ id: 'post-1', interval: true });
  await Promise.resolve();
  const { children } = mockOpenModal.mock.calls[0][0];
  return render(children).container.textContent;
};

describe('calendar repeat posts', () => {
  afterEach(() => {
    mockFeatures.repeatPosts = false;
  });

  it('a stopped repeat links to its published post and is not called recurring while repeats are off', async () => {
    const { container } = renderColumn();
    expect(container.querySelector('[data-tooltip-content="Open Post"]')).toBeTruthy();
    expect(await dropWarning()).not.toContain('This is a recurring post');
  });

  it('a repeat hides the link and is called recurring while repeats are on', async () => {
    mockFeatures.repeatPosts = true;
    const { container } = renderColumn();
    expect(container.querySelector('[data-tooltip-content="Open Post"]')).toBeNull();
    expect(await dropWarning()).toContain('This is a recurring post');
  });

  it('the calendar shows the post itself', () => {
    renderColumn();
    expect(screen.getAllByText(/Weekly video/).length).toBeGreaterThan(0);
  });
});
