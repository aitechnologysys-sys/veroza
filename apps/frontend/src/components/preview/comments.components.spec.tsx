/**
 * @jest-environment @happy-dom/jest-environment
 */
// The comments next to a post, with and without a question for the client.
import { fireEvent, render, screen, waitFor } from '@testing-library/react';

const mockFetch = jest.fn();
jest.mock('@gitroom/react/translation/get.transation.service.client', () => ({
  useT: () => (_key: string, fallback: string) => fallback,
}));
jest.mock('@gitroom/helpers/utils/custom.fetch', () => ({ useFetch: () => mockFetch }));
jest.mock('@gitroom/react/toaster/toaster', () => ({ useToaster: () => ({ show: jest.fn() }) }));
jest.mock('@gitroom/react/helpers/variable.context', () => ({ useVariables: () => ({}) }));
jest.mock('@gitroom/frontend/components/layout/user.context', () => ({ useUser: () => ({ id: 'user1', orgId: 'org1' }) }));
jest.mock('@gitroom/frontend/components/layout/new-modal', () => ({ useModals: () => ({}) }));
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
  mockFetch.mockResolvedValue({ ok: true, status: 200, json: async () => ({}) });
});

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
});
