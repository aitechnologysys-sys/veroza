/**
 * @jest-environment @happy-dom/jest-environment
 */
// Create Post sits in the top bar of every page, so it can't lean on the calendar around it.
import { createElement } from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

const mockOpenModal = jest.fn();
const mockMutate = jest.fn();
const mockState: any = {};
const mockStub = () => null;

jest.mock('swr', () => ({ useSWRConfig: () => ({ mutate: mockMutate }) }));
jest.mock('@gitroom/react/translation/get.transation.service.client', () => ({
  useT: () => (_key: string, fallback: string) => fallback,
}));
jest.mock('@gitroom/frontend/components/launches/helpers/use.integration.list', () => ({
  useIntegrationList: () => ({ data: mockState.channels, isLoading: mockState.loading }),
}));
jest.mock('@gitroom/frontend/components/launches/helpers/use.sets', () => ({
  useSets: () => ({ data: mockState.sets }),
}));
jest.mock('@gitroom/helpers/utils/custom.fetch', () => ({
  useFetch: () => async () => ({ json: async () => ({ date: '2027-01-05T09:00:00' }) }),
}));
jest.mock('@gitroom/frontend/components/layout/new-modal', () => ({
  useModals: () => ({ openModal: mockOpenModal, closeAll: jest.fn() }),
}));
jest.mock('@gitroom/frontend/components/launches/calendar', () => ({ SetSelectionModal: mockStub }));
jest.mock('@gitroom/frontend/components/new-launch/add.edit.modal', () => ({ AddEditModal: mockStub }));
jest.mock('@gitroom/frontend/components/layout/set.timezone', () => ({ fromUtc: (date: string) => date }));

import { NewPost } from '@gitroom/frontend/components/launches/new.post';

const show = (state: any = {}) => {
  Object.assign(mockState, {
    loading: false,
    sets: [],
    channels: [
      { id: 'off', type: 'social', disabled: true, identifier: 'x' },
      { id: 'on', type: 'social', disabled: false, identifier: 'youtube' },
    ],
    ...state,
  });
  render(createElement(NewPost));
};
const open = async () => {
  fireEvent.click(screen.getByLabelText('Create Post'));
  await waitFor(() => expect(mockOpenModal).toHaveBeenCalled());
  return mockOpenModal.mock.calls[0][0];
};

describe('Create Post', () => {
  beforeEach(() => {
    mockOpenModal.mockReset();
    mockMutate.mockReset();
  });
  afterEach(cleanup);

  it('opens the editor with the channels, active ones first', async () => {
    show();
    const { id, children } = await open();

    expect(id).toBe('add-edit-modal');
    expect(children.props.integrations.map((p: any) => p.id)).toEqual(['on', 'off']);
    expect(children.props.allIntegrations).toHaveLength(2);
    expect(children.props.date).toBe('2027-01-05T09:00:00');
  });

  it('a saved post reloads every list of posts on screen and nothing else', async () => {
    show();
    (await open()).children.props.mutate();
    const [matches] = mockMutate.mock.calls[0];

    expect(['/posts-week', '/posts-list-1', '/integrations/list', null].map(matches)).toEqual([
      true,
      true,
      false,
      false,
    ]);
  });

  it('asks for a set first when there are sets', async () => {
    show({ sets: [{ id: 's', name: 'Launch', content: '{"a":1}' }] });
    const { title, children } = await open();
    expect(title).toBe('Select a Set');
    children.props.onSelect({ content: '{"a":1}' });
    await waitFor(() => expect(mockOpenModal).toHaveBeenCalledTimes(2));

    expect(mockOpenModal.mock.calls[1][0].children.props.set).toEqual({ a: 1 });
  });

  it('closing the set picker opens nothing', async () => {
    show({ sets: [{ id: 's' }] });
    (await open()).onClose();
    await new Promise((resolve) => setTimeout(resolve));

    expect(mockOpenModal).toHaveBeenCalledTimes(1);
  });

  it('waits for the channels, and is gone when there are none', () => {
    show({ loading: true, channels: [] });
    expect((screen.getByLabelText('Create Post') as HTMLButtonElement).disabled).toBe(true);
    cleanup();

    show({ channels: [] });
    expect(screen.queryByLabelText('Create Post')).toBeNull();
  });
});
