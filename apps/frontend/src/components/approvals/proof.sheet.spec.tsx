/**
 * @jest-environment @happy-dom/jest-environment
 */
// The page a client opens from the link, in each state the post can be in.
import { fireEvent, render, screen, waitFor } from '@testing-library/react';

// Escapes values like i18next does unless told not to
const mockT = (_key: string, fallback: string, values: Record<string, any> = {}) =>
  fallback.replace(/{{(\w+)}}/g, (_match, name) =>
    values.interpolation?.escapeValue === false
      ? String(values[name])
      : String(values[name]).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/\//g, '&#x2F;')
  );
const mockFetch = jest.fn();
const mockRefresh = jest.fn();
const mockToken = jest.fn(async (): Promise<string | null> => 'token');
let mockSiteKey: string | undefined;

jest.mock('next/navigation', () => ({ useRouter: () => ({ refresh: mockRefresh }) }));
jest.mock('@gitroom/react/translation/get.transation.service.client', () => ({ useT: () => mockT }));
jest.mock('@gitroom/react/helpers/variable.context', () => ({
  useVariables: () => ({ recaptchaSiteKey: mockSiteKey }),
}));
jest.mock('@gitroom/helpers/utils/custom.fetch', () => ({ useFetch: () => mockFetch }));
jest.mock('@gitroom/frontend/components/preview/comments.components', () => ({
  REVIEWER_NAME_KEY: 'preview-reviewer-name',
  loadRecaptchaToken: () => mockToken(),
}));
jest.mock('@gitroom/frontend/components/preview/render.preview.date.client', () => ({
  RenderPreviewDateClient: ({ date }: { date: string }) => date,
}));

import { ProofSheet } from '@gitroom/frontend/components/approvals/proof.sheet';

const FUTURE = '2100-01-08T17:00:00.000Z';
const PAST = '2020-01-08T17:00:00.000Z';
const asked = { type: 'ASKED', version: 1, byTeam: false, createdAt: '2027-01-02T10:00:00.000Z' };
const approved = { ...asked, type: 'APPROVED', name: 'Maria', createdAt: '2027-01-03T14:20:00.000Z' };

const sheet = (approval: Record<string, any> = {}) => (
  <ProofSheet
    previewId="post1"
    approval={{ status: 'WAITING', version: 1, state: 'DRAFT', publishDate: FUTURE, history: [asked], token: 'secret', ...approval } as any}
    channel={{ name: 'Crumb & Co', profile: 'crumbandco', network: 'Bluesky', providerIdentifier: 'bluesky' }}
    extras={['Sourdough Saturday']}
    comments={<div>comments</div>}
  >
    <div>the post</div>
  </ProofSheet>
);
const type = (label: string, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
// On the button itself: happy-dom ignores a submit click on the text inside it
const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
const sent = () => mockFetch.mock.calls.map(([url, options]) => [url, JSON.parse(options.body)]);

beforeEach(() => {
  jest.clearAllMocks();
  localStorage.clear();
  mockSiteKey = 'site-key';
  mockToken.mockResolvedValue('token');
  mockFetch.mockResolvedValue({ ok: true, status: 200, json: async () => ({ late: false }) });
});

describe('ProofSheet', () => {
  it('shows the post with its title, channel and time', () => {
    render(sheet({ version: 2 }));

    for (const text of ['Version 2', 'the post', 'Sourdough Saturday', 'Can this go out?', 'Bluesky (@crumbandco)', 'Goes out', FUTURE, 'comments']) {
      expect(screen.getByText(text)).toBeTruthy();
    }
  });

  it('approves the version on screen and remembers the name', async () => {
    render(sheet());
    type('Your name', ' Maria ');

    press('Approve');

    await waitFor(() => expect(mockRefresh).toHaveBeenCalledTimes(1));
    expect(sent()).toEqual([
      ['/public/posts/post1/approval', { decision: 'approve', version: 1, name: 'Maria', token: 'secret', recaptchaToken: 'token' }],
    ]);
    expect(localStorage.getItem('preview-reviewer-name')).toBe('Maria');
  });

  it('sends the secret part of the link along', async () => {
    render(sheet());
    type('Your name', 'Maria');

    press('Approve');

    await waitFor(() => expect(sent()[0][1]).toMatchObject({ token: 'secret' }));
  });

  it.each([
    ['WAITING', 'DRAFT', 'Your client answers here'],
    ['CHANGES', 'DRAFT', 'Your client answers here'],
    ['APPROVED', 'QUEUE', 'Approved. Thank you!'],
    ['MISSED', 'DRAFT', 'Approved, but its time has passed'],
    ['APPROVED', 'PUBLISHED', 'This post is live'],
    ['WAITING', 'ERROR', 'This post did not go out'],
  ])('%s in %s: a teammate reads "%s", and cannot answer for the client', (status, state, title) => {
    render(sheet({ status, state, token: undefined }));

    expect(screen.getByText('the post')).toBeTruthy();
    expect(screen.getByText(title)).toBeTruthy();
    expect(screen.queryAllByRole('button')).toEqual([]);
    expect(screen.queryByLabelText('Your name')).toBeNull();
  });

  it('pressing Enter again while it is sent does not send it twice', async () => {
    let finish = (_response: any) => {};
    mockFetch.mockReturnValue(new Promise((resolve) => (finish = resolve)));
    render(sheet());
    type('Your name', 'Maria');
    const enter = () => fireEvent.submit(screen.getByLabelText('Your name').closest('form')!);

    enter();
    enter();
    await waitFor(() => expect(mockFetch).toHaveBeenCalled());
    enter();
    finish({ ok: true, status: 200, json: async () => ({}) });
    await waitFor(() => expect(mockRefresh).toHaveBeenCalled());

    expect(mockFetch).toHaveBeenCalledTimes(1);
    expect(screen.queryByText('Your answer was not saved')).toBeNull();
  });

  it('asks for changes with a note', async () => {
    localStorage.setItem('preview-reviewer-name', 'Maria');
    render(sheet());

    press('Ask for changes');
    type('What should change?', 'We open at 8');
    press('Send changes');

    await waitFor(() => expect(mockRefresh).toHaveBeenCalled());
    expect(sent()[0][1]).toMatchObject({ decision: 'changes', name: 'Maria', note: 'We open at 8' });
  });

  it('going back keeps what was typed', () => {
    render(sheet());

    press('Ask for changes');
    type('What should change?', 'We open at 8');
    press('Back');
    press('Ask for changes');

    expect((screen.getByLabelText('What should change?') as HTMLTextAreaElement).value).toBe('We open at 8');
  });

  it('asks for the name and the note before sending', () => {
    render(sheet());

    press('Approve');
    expect(screen.getByRole('alert').textContent).toContain('Add your name');
    press('Ask for changes');
    press('Send changes');
    expect(screen.getByRole('alert').textContent).toContain('Write what should change');

    expect(mockFetch).not.toHaveBeenCalled();
  });

  it('a closed captcha puzzle sends nothing', async () => {
    mockToken.mockResolvedValue(null);
    render(sheet());
    type('Your name', 'Maria');

    press('Approve');

    await waitFor(() => expect(mockToken).toHaveBeenCalled());
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it('shows the reason when the server refuses', async () => {
    mockSiteKey = undefined;
    mockFetch.mockResolvedValue({
      ok: false,
      status: 400,
      json: async () => ({ message: 'Approving by link is not available right now.' }),
    });
    render(sheet());
    type('Your name', 'Maria');

    press('Approve');

    expect((await screen.findByRole('alert')).textContent).toContain('not available right now');
    expect(mockToken).not.toHaveBeenCalled();
    expect(mockRefresh).not.toHaveBeenCalled();
  });

  it.each([
    ['the connection drops', () => mockFetch.mockRejectedValue(new Error('offline'))],
    ['the server fails', () => mockFetch.mockResolvedValue({ ok: false, status: 500, json: async () => ({}) })],
  ])('says nothing changed when %s', async (_name, fail) => {
    fail();
    render(sheet());
    type('Your name', 'Maria');

    press('Approve');

    expect((await screen.findByRole('alert')).textContent).toContain('did not go through');
    expect((screen.getByLabelText('Your name') as HTMLInputElement).value).toBe('Maria');
  });

  it('a post that changed since they opened it offers the new version', async () => {
    mockFetch.mockResolvedValue({ ok: false, status: 409, json: async () => ({}) });
    render(sheet());
    type('Your name', 'Maria');

    press('Approve');
    fireEvent.click(await screen.findByRole('button', { name: 'Show the latest' }));

    expect(mockRefresh).toHaveBeenCalledTimes(1);
  });

  it('warns that a post past its time still needs a new one', () => {
    render(sheet({ publishDate: PAST }));

    expect(screen.getByText(/still needs a new time/)).toBeTruthy();
    expect(screen.getByText('Approve')).toBeTruthy();
  });

  it('approved: a stamp with the name, and a way back until its time', async () => {
    render(sheet({ status: 'APPROVED', state: 'QUEUE', history: [asked, approved] }));

    expect(screen.getByText('Approved')).toBeTruthy();
    expect(screen.getByText('Approved. Thank you!')).toBeTruthy();
    expect(screen.queryByText('Approve')).toBeNull();
    press('Ask for changes instead');
    press('Back');
    expect(screen.getByText('Ask for changes instead')).toBeTruthy();
  });

  it('approved and due: nothing left to change', () => {
    render(sheet({ status: 'APPROVED', state: 'QUEUE', publishDate: PAST, history: [asked, approved] }));

    expect(screen.queryByText('Ask for changes instead')).toBeNull();
  });

  it('approved too late: says it will not go out by itself', () => {
    render(sheet({ status: 'MISSED', publishDate: PAST, history: [asked, approved] }));

    expect(screen.getByText('Approved, but its time has passed')).toBeTruthy();
    expect(screen.getByText('Was due')).toBeTruthy();
  });

  it('after asking for changes they can still approve', async () => {
    localStorage.setItem('preview-reviewer-name', 'Maria');
    render(sheet({ status: 'CHANGES' }));

    expect(screen.getByText('You asked for changes')).toBeTruthy();
    press('Approve this version after all');
    expect(screen.queryByText('Ask for changes')).toBeNull();
    press('Approve');

    await waitFor(() => expect(sent()[0][1]).toMatchObject({ decision: 'approve' }));
  });

  it('on hold: stamped, and it no longer says that it goes out', () => {
    const changes = { ...asked, type: 'CHANGES', name: 'Maria', note: 'We open at 8' };
    render(sheet({ status: 'CHANGES', history: [asked, changes] }));

    expect(screen.getByText('Changes asked')).toBeTruthy();
    expect(screen.getByText('Planned for')).toBeTruthy();
    expect(screen.queryByText('Goes out')).toBeNull();
  });

  it('published: no buttons', () => {
    render(sheet({ status: 'APPROVED', state: 'PUBLISHED', history: [asked, approved] }));

    expect(screen.getByText('This post is live')).toBeTruthy();
    expect(screen.getByText('Went out')).toBeTruthy();
    expect(screen.queryByRole('button')).toBeNull();
  });

  it.each(['WAITING', 'CHANGES', 'SAVING'])('%s and refused at its time: says it did not go out', (status) => {
    render(sheet({ status, state: 'ERROR', publishDate: PAST }));

    expect(screen.getByText('This post did not go out')).toBeTruthy();
    expect(screen.queryByText('Can this go out?')).toBeNull();
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('while there is nothing to answer it can only be reloaded', () => {
    render(sheet({ status: 'SAVING' }));

    expect(screen.getByText('This post is being changed')).toBeTruthy();
    expect(screen.getAllByRole('button').map((button) => button.textContent)).toEqual(['Show the latest']);
  });

  it('a new version shows what they asked for last time', () => {
    const changes = { ...asked, type: 'CHANGES', name: 'Maria', note: 'We open at 8' };
    const { rerender } = render(sheet({ version: 2, history: [asked, changes, { ...asked, version: 2 }] }));
    expect(screen.getByText('You asked for')).toBeTruthy();

    rerender(sheet({ status: 'CHANGES', history: [asked, changes] }));
    expect(screen.queryByText('You asked for')).toBeNull();
  });

  it('a new version starts with a fresh form', () => {
    const { rerender } = render(sheet({ status: 'APPROVED', state: 'QUEUE', history: [asked, approved] }));
    press('Ask for changes instead');

    rerender(sheet({ version: 2 }));

    expect(screen.getByText('Version 2')).toBeTruthy();
    expect(screen.getByText('Approve')).toBeTruthy();
  });
});
