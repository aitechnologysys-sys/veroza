/**
 * @jest-environment @happy-dom/jest-environment
 */
// Repeat posts are off for YouTube verification (features/youtube-automation-off):
// the editor must not offer them on desktop or on the phone. Child editors are stubbed.
import { createElement, ReactNode } from 'react';
import { fireEvent, render, screen } from '@testing-library/react';

const mockFeatures = { publicApi: false, aiAgent: false, webhooks: false, repeatPosts: false, clipping: false };
const stub = () => null;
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
  ShowAllProviders: stub,
}));
jest.mock('@gitroom/frontend/components/new-launch/providers/high.order.provider', () => ({
  getProviderSettingsMeta: () => undefined,
}));
jest.mock('@gitroom/frontend/components/launches/helpers/use.existing.data', () => ({ useExistingData: () => ({}) }));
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
jest.mock('@gitroom/helpers/utils/custom.fetch', () => ({ useFetch: () => jest.fn() }));
jest.mock('@gitroom/frontend/components/layout/new-modal', () => ({ useModals: () => ({ closeAll: jest.fn() }) }));
jest.mock('@gitroom/frontend/components/launches/select.customer', () => ({ SelectCustomer: stub }));
jest.mock('@copilotkit/react-ui', () => ({ CopilotPopup: stub }));
jest.mock('@gitroom/frontend/components/new-launch/dummy.code.component', () => ({ DummyCodeComponent: stub }));
jest.mock('@gitroom/frontend/components/launches/creation.method.badge', () => ({ CreationMethodBadge: stub }));
jest.mock('@gitroom/frontend/components/new-launch/mobile.top.bar', () => ({ MobileTopBar: stub }));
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

import { ManageModal } from '@gitroom/frontend/components/new-launch/manage.modal';

// opens the phone settings sheet, where tags and repeat live
const renderModal = () => {
  const { container } = render(
    createElement(ManageModal as any, { mutate: jest.fn(), onlyValues: [], allIntegrations: [] })
  );
  // the preview toggle and then the settings button share the phone header
  const headerButtons = container.querySelectorAll('.mobile\\:flex.justify-end.cursor-pointer');
  fireEvent.click(headerButtons[headerButtons.length - 1]);
  expect(screen.getByText('Add Tag')).toBeTruthy();
};

describe('editor repeat control', () => {
  afterEach(() => {
    mockFeatures.repeatPosts = false;
  });

  it('desktop and phone repeat controls hidden while repeats are off', () => {
    renderModal();
    expect(screen.queryByText('desktop repeat control')).toBeNull();
    expect(screen.queryByText('Repeat Post')).toBeNull();
  });

  it('desktop and phone repeat controls shown while repeats are on', () => {
    mockFeatures.repeatPosts = true;
    renderModal();
    expect(screen.getByText('desktop repeat control')).toBeTruthy();
    expect(screen.getByText('Repeat Post')).toBeTruthy();
  });
});
