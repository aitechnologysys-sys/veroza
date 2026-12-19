/**
 * @jest-environment @happy-dom/jest-environment
 */
// The writing assistant sends what it reads to OpenAI: YouTube channels stay
// out of it and it can't add or remove one (features/youtube-automation-off).
import { act, render } from '@testing-library/react';

const mockReadables: { value: string }[] = [];
const mockActions: { handler: (args: { integrationsId: string[] }) => Promise<void> }[] = [];
jest.mock('@copilotkit/react-core', () => ({
  useCopilotReadable: (readable: { value: string }) => mockReadables.push(readable),
  useCopilotAction: (action: any) => mockActions.push(action),
}));
jest.mock('@gitroom/frontend/components/launches/helpers/use.move.to.integration', () => ({
  useMoveToIntegrationListener: () => undefined,
}));
jest.mock('@gitroom/react/helpers/delete.dialog', () => ({ deleteDialog: jest.fn() }));
jest.mock('@gitroom/react/helpers/safe.image', () => ({ __esModule: true, default: () => null }));
jest.mock('@gitroom/helpers/utils/timer', () => ({ timer: async () => undefined }));

import { PickPlatforms } from '@gitroom/frontend/components/launches/helpers/pick.platform.component';

const channel = (id: string, identifier: string) =>
  ({ id, identifier, name: `${identifier} channel`, picture: '', disabled: false }) as any;
const youtube = channel('yt1', 'youtube');
const x = channel('x1', 'x');
const linkedin = channel('li1', 'linkedin');

const renderPicker = (selected: any[]) => {
  mockReadables.length = 0;
  mockActions.length = 0;
  const onChange = jest.fn();
  render(
    <PickPlatforms
      integrations={[youtube, x, linkedin]}
      selectedIntegrations={selected}
      onChange={onChange}
      singleSelect={false}
      isMain={true}
    />
  );
  const lastAction = mockActions[mockActions.length - 1];
  return { onChange, readable: mockReadables[mockReadables.length - 1], handler: lastAction.handler };
};

const ids = (call: any[]) => call[0].map((p: any) => p.id).sort();

describe('PickPlatforms and the writing assistant', () => {
  it('the assistant reads every channel except YouTube', () => {
    const { readable } = renderPicker([]);

    const shown = JSON.parse(readable.value).map((p: any) => p.id);
    expect(shown).toEqual(['x1', 'li1']);
  });

  it('the assistant cannot add a YouTube channel', async () => {
    const { handler, onChange } = renderPicker([]);

    await act(() => handler({ integrationsId: ['yt1', 'x1'] }));

    expect(ids(onChange.mock.calls.at(-1))).toEqual(['x1']);
  });

  it('the assistant cannot remove a YouTube channel the user picked', async () => {
    const { handler, onChange } = renderPicker([youtube, x]);

    await act(() => handler({ integrationsId: ['li1'] }));

    expect(ids(onChange.mock.calls.at(-1))).toEqual(['li1', 'yt1']);
  });
});
