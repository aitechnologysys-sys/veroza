/**
 * @jest-environment @happy-dom/jest-environment
 */
// What the team sees: the switch, the message for the client and the record.
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { SWRConfig } from 'swr';

// Escapes values like i18next does unless told not to
const mockT = (_key: string, fallback: string, values: Record<string, any> = {}) =>
  fallback.replace(/{{(\w+)}}/g, (_match, name) =>
    values.interpolation?.escapeValue === false
      ? String(values[name])
      : String(values[name]).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/\//g, '&#x2F;')
  );
const mockShow = jest.fn();
const mockFetch = jest.fn();
const mockCopy = jest.fn();
let mockTier: { client_approvals: boolean } | undefined;

jest.mock('@gitroom/react/translation/get.transation.service.client', () => ({ useT: () => mockT }));
jest.mock('@gitroom/react/toaster/toaster', () => ({ useToaster: () => ({ show: mockShow }) }));
jest.mock('@gitroom/helpers/utils/custom.fetch', () => ({ useFetch: () => mockFetch }));
jest.mock('@gitroom/frontend/components/layout/user.context', () => ({ useUser: () => ({ tier: mockTier }) }));
jest.mock('copy-to-clipboard', () => ({ __esModule: true, default: (text: string) => mockCopy(text) }));

import { ApprovalSwitch } from '@gitroom/frontend/components/approvals/approval.switch';
import { ApprovalSend } from '@gitroom/frontend/components/approvals/approval.send';
import { ApprovalRecord } from '@gitroom/frontend/components/approvals/approval.record';

const answer = (body: any, status = 200) => ({ ok: status < 400, status, json: async () => body });

beforeEach(() => {
  jest.clearAllMocks();
  mockTier = { client_approvals: true };
});

describe('ApprovalSwitch', () => {
  it('turns on and off', () => {
    const onChange = jest.fn();
    const { rerender } = render(<ApprovalSwitch value={false} onChange={onChange} />);
    fireEvent.click(screen.getByRole('switch'));
    rerender(<ApprovalSwitch value={true} onChange={onChange} />);
    fireEvent.click(screen.getByRole('switch'));

    expect(onChange.mock.calls).toEqual([[true], [false]]);
  });

  it('is locked on a plan without approvals and says which plans have it', () => {
    mockTier = { client_approvals: false };
    const onChange = jest.fn();
    render(<ApprovalSwitch row={true} value={false} onChange={onChange} />);

    fireEvent.click(screen.getByRole('switch'));

    expect(onChange).not.toHaveBeenCalled();
    expect(mockShow.mock.calls[0][0]).toContain('Team, Pro and Ultimate');
  });

  it('can still be switched off after a downgrade', () => {
    mockTier = { client_approvals: false };
    const onChange = jest.fn();
    render(<ApprovalSwitch value={true} onChange={onChange} />);

    fireEvent.click(screen.getByRole('switch'));

    expect(onChange).toHaveBeenCalledWith(false);
  });
});

describe('ApprovalSend', () => {
  it('one post: copies a ready message, or only the link', () => {
    render(<ApprovalSend posts={[{ postId: 'post1', channel: 'Crumb & Co', token: 'secret' }]} />);

    fireEvent.click(screen.getByText('Copy message'));
    fireEvent.click(screen.getByText('Copy link only'));

    const link = `${window.location.origin}/p/post1?token=secret`;
    expect(mockCopy.mock.calls[0][0]).toContain('Crumb & Co');
    expect(mockCopy.mock.calls[0][0]).toContain(link);
    expect(mockCopy.mock.calls[1][0]).toBe(link);
  });

  it('several channels: one message with a link for each', () => {
    render(
      <ApprovalSend
        posts={[
          { postId: 'post1', channel: 'Bakery on X', token: 't1' },
          { postId: 'post2', channel: 'Bakery on YouTube', token: 't2' },
        ]}
      />
    );

    fireEvent.click(screen.getByText('Copy message'));

    expect(mockCopy.mock.calls[0][0]).toMatch(/Bakery on X: .*\/p\/post1\?token=t1\nBakery on YouTube: .*\/p\/post2\?token=t2$/);
    expect(screen.queryByText('Copy link only')).toBeNull();
  });
});

describe('ApprovalRecord', () => {
  const approval = (extra: Record<string, any> = {}) => ({
    status: 'WAITING',
    version: 2,
    token: 'secret',
    state: 'DRAFT',
    publishDate: '2100-01-08T17:00:00.000Z',
    history: [
      { type: 'ASKED', version: 1, byTeam: false, createdAt: '2027-01-02T10:00:00.000Z' },
      {
        type: 'CHANGES',
        version: 1,
        byTeam: false,
        name: '<b>Maria</b>',
        note: 'We open at 8',
        createdAt: '2027-01-02T12:00:00.000Z',
      },
      { type: 'ASKED', version: 2, byTeam: false, createdAt: '2027-01-03T10:00:00.000Z' },
    ],
    ...extra,
  });
  const open = (onChange = jest.fn(), onEdit = jest.fn()) => {
    render(
      <SWRConfig value={{ provider: () => new Map(), shouldRetryOnError: false }}>
        <ApprovalRecord
          post={{ id: 'post1', state: 'DRAFT', publishDate: '2100-01-08T17:00:00.000Z', content: '<p>Fresh bread</p><p>From 8am</p>' }}
          onChange={onChange}
          onEdit={onEdit}
        />
      </SWRConfig>
    );
    return onChange;
  };

  it('shows what happened, newest first, with client text as plain text', async () => {
    mockFetch.mockResolvedValue(answer({ approval: approval() }));
    open();
    expect(screen.getByRole('status')).toBeTruthy();

    const events = (await screen.findAllByRole('listitem')).map((item) => item.textContent);

    expect(events[0]).toContain('Version 2 was made');
    expect(events[1]).toContain('<b>Maria</b> asked for changes');
    expect(events[1]).toContain('We open at 8');
  });

  it('starts with where it stands and which post it is about', async () => {
    mockFetch.mockResolvedValue(answer({ approval: approval({ status: 'CHANGES' }) }));
    open();

    expect(await screen.findByText('Changes')).toBeTruthy();
    expect(screen.getByText(/^Fresh bread From 8am/)).toBeTruthy();
  });

  it('names every other kind of event', async () => {
    const event = (type: string, extra = {}) => ({
      type,
      version: 1,
      byTeam: false,
      createdAt: '2027-01-02T10:00:00.000Z',
      ...extra,
    });
    mockFetch.mockResolvedValue(
      answer({
        approval: approval({
          history: [
            event('APPROVED', { name: 'Maria' }),
            event('MOVED'),
            event('OFF'),
          ],
        }),
      })
    );
    open();

    const text = (await screen.findAllByRole('listitem')).map((item) => item.textContent).join();

    expect(text).toContain('Maria approved version 1');
    expect(text).toContain('The post moved to another time');
    expect(text).toContain('Client approval was switched off');
  });

  it('marks the version on screen as approved and refreshes the calendar', async () => {
    mockFetch.mockImplementation(async (_url: string, options?: any) =>
      options
        ? answer({ late: false })
        : answer({
            approval: approval(
              mockFetch.mock.calls.some(([, o]) => o)
                ? {
                    status: 'APPROVED',
                    history: [
                      { type: 'APPROVED', version: 2, byTeam: true, name: 'Dana', createdAt: '2027-01-03T10:00:00.000Z' },
                    ],
                  }
                : {}
            ),
          })
    );
    const onChange = open();

    fireEvent.click(await screen.findByText('Mark as approved'));

    expect(await screen.findByText('Dana marked version 2 as approved')).toBeTruthy();
    const [url, options] = mockFetch.mock.calls.find(([, o]) => o)!;
    expect([url, options.method, options.body]).toEqual(['/posts/post1/approval', 'POST', '{"version":2}']);
    await waitFor(() => expect(onChange).toHaveBeenCalled());
    expect(screen.queryByText('Mark as approved')).toBeNull();
  });

  it.each([
    [answer({ message: 'This post changed since you opened it.' }, 409), 'changed since'],
    [answer({}, 500), 'Could not save this'],
  ])('says why it could not be marked as approved', async (refusal, message) => {
    mockFetch.mockImplementation(async (_url: string, options?: any) =>
      options ? refusal : answer({ approval: approval() })
    );
    open();

    fireEvent.click(await screen.findByText('Mark as approved'));

    await waitFor(() => expect(mockShow.mock.calls[0]?.[0]).toContain(message));
    expect(mockShow.mock.calls[0][1]).toBe('warning');
  });

  it.each([
    [{}, 'once your client approves'],
    [{ status: 'CHANGES' }, 'on hold'],
    [{ publishDate: '2020-01-08T17:00:00.000Z' }, 'without an answer'],
    [{ status: 'MISSED' }, 'said yes after'],
    [{ status: 'APPROVED' }, 'saved as a draft'],
    [{ state: 'ERROR', publishDate: '2020-01-08T17:00:00.000Z' }, 'did not go out, because your client'],
  ])('says what to do next (%j)', async (extra, text) => {
    mockFetch.mockResolvedValue(answer({ approval: approval(extra) }));
    open();

    expect(await screen.findByText(new RegExp(text))).toBeTruthy();
  });

  it.each([
    [{ status: 'CHANGES' }, 'Edit post'],
    [{ status: 'APPROVED' }, 'Edit post'],
    [{ state: 'ERROR', publishDate: '2020-01-08T17:00:00.000Z' }, 'Edit post'],
    [{ status: 'MISSED' }, 'Pick a new time'],
    [{ publishDate: '2020-01-08T17:00:00.000Z' }, 'Pick a new time'],
  ])('when the team is next, the first button opens the editor (%j)', async (extra, name) => {
    mockFetch.mockResolvedValue(answer({ approval: approval(extra) }));
    const onEdit = jest.fn();
    open(jest.fn(), onEdit);
    await screen.findByText(name);

    fireEvent.click(screen.getAllByRole('button').find((b) => b.textContent === name)!);

    expect(onEdit).toHaveBeenCalledTimes(1);
  });

  it('a post that was refused at its time cannot be marked as approved', async () => {
    mockFetch.mockResolvedValue(answer({ approval: approval({ state: 'ERROR' }) }));
    open();
    await screen.findByText('Edit post');

    expect(screen.queryByText('Mark as approved')).toBeNull();
  });

  it('while the client is next, or it is on the schedule, there is nothing to edit', async () => {
    mockFetch.mockResolvedValue(answer({ approval: approval({ status: 'APPROVED', state: 'QUEUE' }) }));
    open();
    await screen.findByText('Copy the client link');

    expect(screen.queryByText('Edit post')).toBeNull();
    expect(screen.queryByText('Pick a new time')).toBeNull();
  });

  it('copies the client link', async () => {
    mockFetch.mockResolvedValue(answer({ approval: approval() }));
    open();

    fireEvent.click(await screen.findByText('Copy the client link'));

    expect(mockCopy).toHaveBeenCalledWith(`${window.location.origin}/p/post1?token=secret`);
  });

  it('a failed load can be tried again', async () => {
    mockFetch.mockResolvedValueOnce(answer({}, 500)).mockResolvedValue(answer({ approval: null }));
    open();

    fireEvent.click(await screen.findByText('Try again'));

    expect(await screen.findByText(/does not need client approval/)).toBeTruthy();
  });
});
