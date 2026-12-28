// The page behind the client link, rendered the way the server does it.
import { ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

const mockFetch = jest.fn();
const mockSheet = jest.fn();
jest.mock('@gitroom/helpers/utils/internal.fetch', () => ({ internalFetch: (path: string) => mockFetch(path) }));
jest.mock('@gitroom/helpers/utils/sanitize.post.content', () => ({ sanitizePostContent: (html: string) => html }));
jest.mock('@gitroom/react/translation/get.translation.service.backend', () => ({
  getT: async () => (_key: string, fallback: string) => fallback,
}));
jest.mock('next/link', () => ({ __esModule: true, default: () => 'client-side link' }));
jest.mock('@gitroom/react/helpers/safe.image', () => ({ __esModule: true, default: () => null }));
jest.mock('@gitroom/react/helpers/video.or.image', () => ({ VideoOrImage: ({ src }: { src: string }) => src }));
jest.mock('@gitroom/frontend/components/preview/comments.components', () => ({ CommentsComponents: () => 'comments' }));
jest.mock('@gitroom/frontend/components/preview/preview.comments.context', () => ({
  PreviewCommentsProvider: ({ children }: { children: ReactNode }) => children,
}));
jest.mock('@gitroom/frontend/components/preview/post.content.client', () => ({
  PostContentClient: ({ html }: { html: string }) => html,
}));
jest.mock('@gitroom/frontend/components/preview/copy.client', () => ({
  CopyClient: ({ token }: { token?: string }) => `copy link ${token || ''}`,
}));
jest.mock('@gitroom/frontend/components/preview/render.preview.date.client', () => ({
  RenderPreviewDateClient: ({ date }: { date: string }) => date,
}));
jest.mock('@gitroom/frontend/components/launches/creation.method.badge', () => ({ CreationMethodBadge: () => null }));
jest.mock('@gitroom/frontend/components/approvals/proof.sheet', () => ({
  ProofSheet: ({ children, comments, ...props }: any) => {
    mockSheet(props);
    return ['proof sheet', children, comments];
  },
}));

import Preview, { metadata } from '@gitroom/frontend/app/(app)/(preview)/p/[id]/page';
import Loading from '@gitroom/frontend/app/(app)/(preview)/p/[id]/loading';

const part = (id: string, content: string, image = '[]', waitsForAnswer = false) => ({
  waitsForAnswer,
  id,
  content,
  image,
  publishDate: '2100-01-08T17:00:00.000Z',
  organizationId: 'org1',
  shownSettings: ['Sourdough Saturday'],
  integration: { name: 'Crumb & Co', profile: 'crumbandco', providerIdentifier: 'bluesky', picture: '/a.png' },
});
const thread = [part('post1', 'Fresh bread', JSON.stringify([{ name: 'loaf', path: '/loaf.png' }])), part('part2', 'From 8am')];

const open = async (
  approval: any,
  post: any[] = thread,
  search: { token?: string; share?: string } = { token: 'secret' },
  ok = true
) => {
  mockFetch.mockImplementation(async (path: string) => ({
    ok,
    json: async () => (path.includes('/approval') ? { approval } : post),
  }));
  return renderToStaticMarkup(
    await Preview({ params: Promise.resolve({ id: 'post1' }), searchParams: Promise.resolve(search) })
  );
};

beforeEach(() => jest.clearAllMocks());

describe('client preview page', () => {
  it('reads the approval before the post, so nobody approves a version they did not see', async () => {
    await open(null);

    expect(mockFetch.mock.calls.map(([path]) => path)).toEqual([
      '/public/posts/post1/approval?token=secret',
      '/public/posts/post1',
    ]);
  });

  it('without the token it is a plain preview, and nothing about the approval is asked', async () => {
    const html = await open({ status: 'WAITING', version: 1 }, thread, {});

    expect(mockSheet).not.toHaveBeenCalled();
    expect(html).toContain('comments');
    expect(mockFetch.mock.calls.map(([path]) => path)).toEqual(['/public/posts/post1']);
  });

  it.each([
    ['no token', {}, true, true],
    ['a wrong token', { token: 'wrong' }, true, true],
    ['nothing to answer', {}, false, false],
  ])('says that a link without the secret only shows the post: %s', async (_name, search, waits, hint) => {
    const html = await open(null, [part('post1', 'Fresh bread', '[]', waits)], search);

    expect(html.includes('This link only shows the post.')).toBe(hint);
    expect(html).toContain('Fresh bread');
  });

  it('a signed-in teammate sees the approval, and shares the link that can answer', async () => {
    const approval = { status: 'WAITING', version: 1, token: 'secret' };

    const html = await open(approval, thread, { share: 'true' });

    expect(mockFetch.mock.calls[0][0]).toBe('/posts/post1/approval');
    // the form must not get the secret: a teammate would answer as the client
    expect(mockSheet.mock.calls[0][0].approval).toEqual({ ...approval, token: undefined });
    expect(html).toContain('copy link secret');
  });

  it('anyone else with the address of a teammate gets the plain preview', async () => {
    await open({ status: 'WAITING', version: 1 }, thread, { share: 'true' }, false);

    expect(mockSheet).not.toHaveBeenCalled();
  });

  it.each(['WAITING', 'CHANGES', 'APPROVED', 'MISSED', 'SAVING'])('%s: shows the whole thread on the proof sheet', async (status) => {
    const approval = { status, version: 2 };

    const html = await open(approval);

    for (const text of ['proof sheet', 'Fresh bread', '/loaf.png', 'From 8am', 'comments']) {
      expect(html).toContain(text);
    }
    expect(mockSheet.mock.calls[0][0]).toMatchObject({
      previewId: 'post1',
      approval: { ...approval, token: 'secret' },
      channel: { name: 'Crumb & Co' },
      extras: ['Sourdough Saturday'],
    });
  });

  it.each([null, { status: 'NOT_ASKED' }, { status: 'OFF' }])('without a question for the client it looks as before (%j)', async (approval) => {
    const html = await open(approval);

    expect(mockSheet).not.toHaveBeenCalled();
    expect(html).toContain('From 8am');
    expect(html).toContain('comments');
    expect(html).toContain('Publication Date:');
  });

  it('offers to copy the link only to the person who shares it', async () => {
    expect(await open(null)).not.toContain('copy link');
    expect(await open(null, thread, { share: 'true' })).toContain('copy link');
  });

  it('a link that leads nowhere says what to do', async () => {
    const html = await open(null, []);

    expect(html).toContain('This link does not work');
    expect(html).toContain('Ask the person who sent it to you');
  });

  it('leaves with a full page load, and never sends its address along', async () => {
    const html = await open(null);

    expect(html).toContain('<a href="/"');
    expect(html).not.toContain('client-side link');
    expect(metadata.referrer).toBe('strict-origin');
  });

  it('says it is loading', () => {
    expect(renderToStaticMarkup(<Loading />)).toContain('aria-label="Loading"');
  });
});
