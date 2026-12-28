/**
 * @jest-environment @happy-dom/jest-environment
 */
// The client approval switch in the editor. Child editors are stubbed.
import { createElement, ReactNode } from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';

const mockFeatures = { repeatPosts: false };
const stub = () => null;
let mockExisting: any = {};
const mockFetch = jest.fn();
const mockOpenModal = jest.fn();
const mockTopBar = jest.fn((_props: any) => null);
const mockProviders = ({ ref }: any) => {
  ref.current = {
    getAllValues: async () => [{ id: 'channel1', settings: {}, values: [{ id: 'post1', content: 'Hello', media: [] }] }],
  };
  return null;
};
const children = ({ children }: { children?: ReactNode }) => createElement('div', null, children);

jest.mock('@gitroom/react/helpers/variable.context', () => ({ useFeatures: () => mockFeatures }));
jest.mock('@gitroom/react/translation/get.transation.service.client', () => ({
  useT: () => (_key: string, fallback: string) => fallback,
}));
jest.mock('@gitroom/frontend/components/new-launch/add.edit.modal', () => ({}));
jest.mock('@gitroom/frontend/components/new-launch/picks.socials.component', () => ({ PicksSocialsComponent: stub }));
jest.mock('@gitroom/frontend/components/new-launch/editor', () => ({ EditorWrapper: stub }));
jest.mock('@gitroom/frontend/components/new-launch/select.current', () => ({ SelectCurrent: stub }));
jest.mock('@gitroom/frontend/components/new-launch/providers/show.all.providers', () => ({
  Providers: [],
  ShowAllProviders: mockProviders,
}));
jest.mock('@gitroom/frontend/components/new-launch/providers/high.order.provider', () => ({
  getProviderSettingsMeta: () => undefined,
}));
jest.mock('@gitroom/frontend/components/launches/helpers/use.existing.data', () => ({ useExistingData: () => mockExisting }));
jest.mock('@gitroom/frontend/components/launches/helpers/date.picker', () => ({
  DatePicker: stub,
  DatePickerPanel: stub,
}));
jest.mock('@gitroom/frontend/components/launches/repeat.component', () => ({
  RepeatComponent: () => createElement('div', null, 'desktop repeat control'),
}));
jest.mock('@gitroom/frontend/components/launches/tags.component', () => ({ TagsComponent: stub }));
jest.mock('@gitroom/react/toaster/toaster', () => ({ useToaster: () => ({ show: jest.fn() }) }));
jest.mock('@gitroom/react/helpers/delete.dialog', () => ({ deleteDialog: jest.fn() }));
jest.mock('@gitroom/helpers/utils/custom.fetch', () => ({ useFetch: () => mockFetch }));
jest.mock('@gitroom/frontend/components/layout/new-modal', () => ({ useModals: () => ({ closeAll: jest.fn(), openModal: mockOpenModal }) }));
jest.mock('@gitroom/frontend/components/launches/select.customer', () => ({ SelectCustomer: stub }));
jest.mock('@copilotkit/react-ui', () => ({ CopilotPopup: stub }));
jest.mock('@gitroom/frontend/components/new-launch/dummy.code.component', () => ({ DummyCodeComponent: stub }));
jest.mock('@gitroom/frontend/components/launches/creation.method.badge', () => ({ CreationMethodBadge: stub }));
jest.mock('@gitroom/frontend/components/new-launch/mobile.top.bar', () => ({ MobileTopBar: mockTopBar }));
jest.mock('@gitroom/frontend/components/ui/bottom.sheet.component', () => ({
  BottomSheet: children,
  BottomSheetButton: stub,
  BottomSheetHeader: stub,
  BottomSheetRow: ({ label }: { label: string }) => createElement('div', null, label),
}));
jest.mock('@gitroom/frontend/components/ui/is.scroll.hook', () => ({ useHasScroll: () => false }));
jest.mock('@gitroom/frontend/components/settings/shortlink-preference.component', () => ({
  useShortlinkPreference: () => ({ data: undefined }),
}));
jest.mock('@gitroom/react/form/button', () => ({ Button: children }));
jest.mock('@gitroom/frontend/components/new-launch/media.settings.section', () => ({
  MediaSettingsSection: stub,
  useMediaSettingsValues: () => [],
}));
jest.mock('@gitroom/frontend/components/layout/user.context', () => ({
  useUser: () => ({ tier: { client_approvals: true } }),
}));

import { ManageModal } from '@gitroom/frontend/components/new-launch/manage.modal';
import { useLaunchStore } from '@gitroom/frontend/components/new-launch/store';

const integration = { id: 'channel1', name: 'Crumb & Co', identifier: 'bluesky' } as any;
const existing = (status?: string) => ({
  integration: 'channel1',
  group: 'group1',
  settings: {},
  posts: [{ id: 'post1', state: 'DRAFT', approval: status ? { status } : null }],
});

const open = (
  data: any = {},
  saved: any[] = [{ postId: 'post1', integration: 'channel1' }],
  props: Record<string, any> = {}
) => {
  mockExisting = data;
  useLaunchStore.setState({
    integrations: [integration],
    selectedIntegrations: [{ settings: {}, integration, ref: { current: null } } as any],
  });
  mockFetch.mockImplementation(async (url: string) => ({
    ok: true,
    status: 200,
    json: async () =>
      url === '/posts/valid'
        ? [{ id: 'channel1', name: 'Crumb & Co', identifier: 'bluesky', valid: true, errors: true }]
        : url === '/posts/should-shortlink'
        ? { ask: false }
        : saved,
  }));
  render(createElement(ManageModal as any, { mutate: jest.fn(), onlyValues: [], allIntegrations: [], ...props }));
};
const phoneActions = () => mockTopBar.mock.calls[mockTopBar.mock.calls.length - 1][0].actions.map((a: any) => a.label);
const request = async () => {
  await waitFor(() => expect(mockFetch.mock.calls.some(([url]) => url === '/posts')).toBe(true));
  return JSON.parse(mockFetch.mock.calls.find(([url]) => url === '/posts')![1].body);
};
const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }));

describe('editor client approval', () => {
  beforeEach(() => jest.clearAllMocks());

  it('post now goes away, on desktop and phones, while the switch is on', () => {
    open();
    expect(screen.getByText('Post Now')).toBeTruthy();
    expect(phoneActions()).toContain('Post Now');

    fireEvent.click(screen.getByRole('switch'));

    expect(screen.queryByText('Post Now')).toBeNull();
    expect(phoneActions()).not.toContain('Post Now');
  });

  it.each([
    [undefined, 'false'],
    ['OFF', 'false'],
    ['WAITING', 'true'],
    ['APPROVED', 'true'],
  ])('a post with approval %s opens with the switch at %s', (status, checked) => {
    open(existing(status));

    expect(screen.getByRole('switch').getAttribute('aria-checked')).toBe(checked);
  });

  it('an untouched switch is not sent, so the stored choice stays', async () => {
    open(existing('WAITING'));

    press('Schedule');

    expect(await request()).not.toHaveProperty('needsApproval');
  });

  it('a copy of a post that needs approval needs it too', async () => {
    open({}, undefined, { needsApproval: true });
    expect(screen.getByRole('switch').getAttribute('aria-checked')).toBe('true');

    press('Add to calendar');

    expect(await request()).toMatchObject({ needsApproval: true });
  });

  it('the last choice is sent', async () => {
    open(existing('WAITING'));

    fireEvent.click(screen.getByRole('switch'));
    fireEvent.click(screen.getByRole('switch'));
    fireEvent.click(screen.getByRole('switch'));
    press('Schedule');

    expect(await request()).toMatchObject({ needsApproval: false });
  });

  it('offers the link for each post that waits for the client', async () => {
    open({}, [{ postId: 'post1', integration: 'channel1', waitingForClient: true, approvalToken: 'secret' }]);

    fireEvent.click(screen.getByRole('switch'));
    press('Add to calendar');

    expect(await request()).toMatchObject({ type: 'schedule', needsApproval: true });
    await waitFor(() => expect(mockOpenModal).toHaveBeenCalledTimes(1));
    expect(mockOpenModal.mock.calls[0][0].children.props.posts).toEqual([
      { postId: 'post1', channel: 'Crumb & Co', token: 'secret' },
    ]);
  });

  it('a normal save offers no link', async () => {
    open();

    press('Add to calendar');

    await request();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(mockOpenModal).not.toHaveBeenCalled();
  });

  it('phones have the switch in the settings sheet', () => {
    open();
    const headerButtons = document.querySelectorAll('.mobile\\:flex.justify-end.cursor-pointer');
    fireEvent.click(headerButtons[headerButtons.length - 1]);

    expect(screen.getAllByRole('switch')).toHaveLength(2);
  });
});
