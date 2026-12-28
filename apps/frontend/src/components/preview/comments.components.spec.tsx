/**
 * @jest-environment @happy-dom/jest-environment
 */
// The comments next to a post, with and without a question for the client.
import { fireEvent, render, screen, waitFor } from '@testing-library/react';

const mockFetch = jest.fn();
const mockToast = jest.fn();
let mockUser: any;
let mockSiteKey: string | undefined;
jest.mock('@gitroom/react/translation/get.transation.service.client', () => ({
  useT: () => (_key: string, fallback: string) => fallback,
}));
jest.mock('@gitroom/helpers/utils/custom.fetch', () => ({ useFetch: () => mockFetch }));
jest.mock('@gitroom/react/toaster/toaster', () => ({ useToaster: () => ({ show: mockToast }) }));
jest.mock('@gitroom/react/helpers/variable.context', () => ({ useVariables: () => ({ recaptchaSiteKey: mockSiteKey }) }));
jest.mock('@gitroom/frontend/components/layout/user.context', () => ({ useUser: () => mockUser }));
jest.mock('@gitroom/frontend/components/layout/new-modal', () => ({ useModals: () => ({
    openModal: ({ children }: any) => children(() => undefined).props.onConfirm('Maria'),
  }),
}));
jest.mock('@gitroom/frontend/components/preview/preview.comments.context', () => ({
  usePreviewComments: () => ({
    previewId: 'post1',
    postIds: ['post1'],
    organizationId: 'org1',
    comments: [],
    isLoading: false,
    pending: null,
    setPending: jest.fn(),
    mutate: jest.fn(),
  }),
}));

import { CommentsComponents } from '@gitroom/frontend/components/preview/comments.components';

beforeEach(() => {
  jest.clearAllMocks();
  mockUser = { id: 'user1', orgId: 'org1' };
  mockSiteKey = undefined;
  mockFetch.mockResolvedValue({ ok: true, status: 200, json: async () => ({}) });
});

// Google's script, answering at once
let mockAnswer: (token: string) => void;
(window as any).grecaptcha = {
  render: (_box: any, options: any) => {
    mockAnswer = options.callback;
    return 0;
  },
  reset: () => undefined,
  execute: () => mockAnswer('captcha'),
};

describe('CommentsComponents', () => {
  it('next to an approval: says that a comment does not stop the post', () => {
    render(<CommentsComponents previewId="post1" asksClient={true} />);

    expect(screen.getByText(/does not stop the post/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Add comment' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Post' })).toBeNull();
  });

  it('on its own it looks as before', () => {
    render(<CommentsComponents previewId="post1" />);

    expect(screen.queryByText(/does not stop the post/)).toBeNull();
    expect(screen.getByRole('button', { name: 'Post' })).toBeTruthy();
  });

  it('sends the comment of a signed-in user', async () => {
    render(<CommentsComponents previewId="post1" asksClient={true} />);
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Lovely photo' } });

    fireEvent.click(screen.getByRole('button', { name: 'Add comment' }));

    await waitFor(() => expect(mockFetch).toHaveBeenCalled());
    const [url, options] = mockFetch.mock.calls[0];
    expect(url).toBe('/posts/post1/comments');
    expect(JSON.parse(options.body)).toMatchObject({ content: 'Lovely photo' });
  });

  const comment = () => {
    render(<CommentsComponents previewId="post1" />);
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Lovely photo' } });
    fireEvent.click(screen.getByRole('button', { name: 'Post' }));
  };

  it.each([
    ['someone without an account', undefined],
    ['a client with an account of their own', { id: 'user2', orgId: 'org2' }],
  ])('%s comments as a guest', async (_name, user) => {
    mockUser = user;
    mockSiteKey = 'site';
    comment();

    await waitFor(() => expect(mockFetch).toHaveBeenCalled());
    const [url, options] = mockFetch.mock.calls[0];
    expect(url).toBe('/public/posts/post1/comments');
    expect(JSON.parse(options.body)).toEqual({
      content: 'Lovely photo',
      displayName: 'Maria',
      recaptchaToken: 'captcha',
    });
  });

  it.each([
    [undefined, 'Sign in to comment on this post'],
    [{ id: 'user2', orgId: 'org2' }, 'Could not post the comment'],
  ])('without a captcha a guest (%p) is told "%s"', async (user, text) => {
    mockUser = user;
    comment();

    await waitFor(() => expect(mockToast).toHaveBeenCalledWith(text, 'warning'));
    expect(mockFetch).not.toHaveBeenCalled();
  });
});
