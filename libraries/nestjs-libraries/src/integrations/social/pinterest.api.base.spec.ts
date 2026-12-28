/**
 * Pinterest API base (production vs Sandbox).
 *
 * Pinterest issues separate tokens per environment: a token from
 * api-sandbox.pinterest.com is refused by api.pinterest.com and the other way
 * round. So while PINTEREST_API_BASE points at the sandbox (Trial access, the
 * Standard access demo), every API call the provider makes must use that one
 * base - a single hardcoded production URL (the token probe before a Pin is
 * created used to be one) breaks publishing. The consent page is the same
 * www.pinterest.com page in both environments.
 *
 * Also covers List boards pagination: Pinterest can answer a page with no items
 * that still carries a bookmark, so a board can be on a later page.
 */
// this.fetch waits 5 s before retrying a 429; don't make the tests wait.
jest.mock('@gitroom/helpers/utils/timer', () => ({
  timer: jest.fn(async () => undefined),
}));

import {
  PinterestProvider,
  pinterestApi,
  PINTEREST_PRODUCTION_API,
} from '@gitroom/nestjs-libraries/integrations/social/pinterest.provider';
import {
  BadBody,
  RefreshToken,
} from '@gitroom/nestjs-libraries/integrations/social.abstract';

const SANDBOX = 'https://api-sandbox.pinterest.com';

// Like mockFetch, but the route also chooses the HTTP status.
const mockFetchWithStatus = (
  route: (url: string, init?: RequestInit) => { status: number; body: unknown }
) => {
  const fn = jest.fn(async (url: string, init?: RequestInit) => {
    const { status, body } = route(String(url), init);
    return {
      ok: status >= 200 && status < 300,
      status,
      json: async () => body,
      text: async () => JSON.stringify(body),
    } as Partial<Response>;
  });
  (global as any).fetch = fn;
  return fn;
};

const unauthorized = {
  status: 401,
  body: { code: 2, message: 'Authentication failed.' },
};

type Route = (url: string, init?: RequestInit) => unknown;

const mockFetch = (route: Route) => {
  const fn = jest.fn(async (url: string, init?: RequestInit) => {
    const body = route(String(url), init);
    return {
      ok: true,
      status: 200,
      json: async () => body,
      text: async () => JSON.stringify(body),
    } as Partial<Response>;
  });
  (global as any).fetch = fn;
  return fn;
};

const calledUrls = (fn: jest.Mock) => fn.mock.calls.map(([url]) => String(url));

// Answers every endpoint the provider calls with a minimal valid body.
const pinterestApiStub: Route = (url) => {
  if (url.includes('/v5/oauth/token')) {
    return {
      access_token: 'access',
      refresh_token: 'refresh',
      expires_in: 2592000,
      scope: 'boards:read,boards:write,pins:read,pins:write,user_accounts:read',
    };
  }
  if (url.includes('/v5/user_account/analytics')) {
    return { all: { daily_metrics: [] } };
  }
  if (url.includes('/v5/user_account')) {
    return { id: '123', username: 'demo', profile_image: '' };
  }
  if (url.includes('/v5/boards')) {
    return { items: [{ id: '1', name: 'Postaryx Demo' }], bookmark: null };
  }
  if (url.includes('/v5/media/')) {
    return { status: 'succeeded' };
  }
  if (url.includes('/analytics')) {
    return { all: { summary_metrics: { IMPRESSION: 1 } } };
  }
  if (url.includes('/v5/pins')) {
    return { id: '987' };
  }
  return {};
};

const pending = {
  mediaId: '',
  message: 'Test Pin published from Postaryx',
  settings: { board: '1', title: 'Test', link: 'https://postaryx.com' },
  imagePaths: ['https://app.postaryx.com/uploads/a.png'],
};

describe('pinterestApi()', () => {
  const saved = process.env.PINTEREST_API_BASE;
  afterEach(() => {
    if (saved === undefined) delete process.env.PINTEREST_API_BASE;
    else process.env.PINTEREST_API_BASE = saved;
  });

  it('defaults to production when unset', () => {
    delete process.env.PINTEREST_API_BASE;
    expect(pinterestApi()).toBe(PINTEREST_PRODUCTION_API);
  });

  it.each(['', '   '])('defaults to production when blank (%j)', (value) => {
    process.env.PINTEREST_API_BASE = value;
    expect(pinterestApi()).toBe(PINTEREST_PRODUCTION_API);
  });

  it('uses the configured base without a trailing slash', () => {
    process.env.PINTEREST_API_BASE = ` ${SANDBOX}/ `;
    expect(pinterestApi()).toBe(SANDBOX);
  });
});

describe.each([
  ['sandbox', SANDBOX, SANDBOX],
  ['production (unset)', undefined, PINTEREST_PRODUCTION_API],
])('PinterestProvider on %s', (_name, envValue, expectedBase) => {
  const saved = process.env.PINTEREST_API_BASE;
  let provider: PinterestProvider;

  beforeEach(() => {
    if (envValue === undefined) delete process.env.PINTEREST_API_BASE;
    else process.env.PINTEREST_API_BASE = envValue;
    provider = new PinterestProvider();
  });

  afterEach(() => {
    delete (global as any).fetch;
    if (saved === undefined) delete process.env.PINTEREST_API_BASE;
    else process.env.PINTEREST_API_BASE = saved;
  });

  const expectAllOnBase = (fn: jest.Mock) => {
    const urls = calledUrls(fn);
    expect(urls.length).toBeGreaterThan(0);
    for (const url of urls) {
      expect(url.startsWith(`${expectedBase}/v5/`)).toBe(true);
    }
  };

  it('keeps the consent page on www.pinterest.com', async () => {
    const { url } = await provider.generateAuthUrl();
    expect(url.startsWith('https://www.pinterest.com/oauth/?')).toBe(true);
  });

  it('exchanges the code and reads the account on the same base', async () => {
    const fn = mockFetch(pinterestApiStub);
    await provider.authenticate({ code: 'c', codeVerifier: 'v', refresh: '' });
    expectAllOnBase(fn);
    expect(calledUrls(fn)).toEqual([
      `${expectedBase}/v5/oauth/token`,
      `${expectedBase}/v5/user_account`,
    ]);
  });

  it('refreshes the token on the same base', async () => {
    const fn = mockFetch(pinterestApiStub);
    await provider.refreshToken('refresh');
    expectAllOnBase(fn);
  });

  it('loads boards on the same base', async () => {
    const fn = mockFetch(pinterestApiStub);
    await provider.boards('access');
    expectAllOnBase(fn);
  });

  it('probes the token and creates the Pin on the same base', async () => {
    const fn = mockFetch(pinterestApiStub);
    // arm (token probe), witness, then create
    const armed = await provider.finalizePost('access', pending as any, {} as any);
    const witnessed = await provider.checkPostStatus(
      'access',
      (armed as any).pendingData,
      {} as any
    );
    const created = await provider.finalizePost(
      'access',
      (witnessed as any).pendingData,
      {} as any
    );
    expect(created).toMatchObject({ status: 'completed', postId: '987' });
    expectAllOnBase(fn);
    expect(calledUrls(fn)).toEqual([
      `${expectedBase}/v5/user_account`,
      `${expectedBase}/v5/pins`,
    ]);
  });

  it('checks video processing on the same base', async () => {
    const fn = mockFetch(pinterestApiStub);
    await provider.checkPostStatus(
      'access',
      { ...pending, mediaId: 'm1' } as any,
      {} as any
    );
    expectAllOnBase(fn);
  });

  it('reads analytics on the same base', async () => {
    const fn = mockFetch(pinterestApiStub);
    await provider.analytics('123', 'access', 30);
    await provider.postAnalytics('i', 'access', '987', 30);
    expectAllOnBase(fn);
  });
});

describe('PinterestProvider source', () => {
  it('has no hardcoded Pinterest API host outside the production default', () => {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const fs = require('node:fs');
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const path = require('node:path');
    const src: string = fs.readFileSync(
      path.join(__dirname, 'pinterest.provider.ts'),
      'utf8'
    );
    const hardcoded = src
      .split('\n')
      .filter((l) => !l.trim().startsWith('//'))
      .filter((l) => /['"`]https:\/\/api(-sandbox)?\.pinterest\.com/.test(l));
    // The only allowed literal is the production default itself.
    expect(hardcoded).toEqual([
      "export const PINTEREST_PRODUCTION_API = 'https://api.pinterest.com';",
    ]);
  });
});

describe('PinterestProvider.boards pagination', () => {
  afterEach(() => {
    delete (global as any).fetch;
  });

  it('follows bookmarks, including an empty page that has one', async () => {
    const pages: Record<string, unknown> = {
      '': { items: [{ id: '1', name: 'First' }], bookmark: 'b1' },
      b1: { items: [], bookmark: 'b2' },
      b2: { items: [{ id: '2', name: 'Postaryx Demo' }], bookmark: null },
    };
    const fn = mockFetch((url) => {
      const bookmark = new URL(url).searchParams.get('bookmark') || '';
      return pages[bookmark];
    });

    const boards = await new PinterestProvider().boards('access');

    expect(boards).toEqual([
      { id: '1', name: 'First' },
      { id: '2', name: 'Postaryx Demo' },
    ]);
    expect(fn).toHaveBeenCalledTimes(3);
  });

  it('stops when Pinterest repeats the same bookmark', async () => {
    const fn = mockFetch(() => ({ items: [], bookmark: 'same' }));
    expect(await new PinterestProvider().boards('access')).toEqual([]);
    expect(fn).toHaveBeenCalledTimes(2);
  });

  it('caps the walk at 20 pages', async () => {
    let n = 0;
    const fn = mockFetch(() => ({ items: [], bookmark: `b${++n}` }));
    await new PinterestProvider().boards('access');
    expect(fn).toHaveBeenCalledTimes(20);
  });

  it('returns an empty list when Pinterest returns no items', async () => {
    mockFetch(() => ({}));
    expect(await new PinterestProvider().boards('access')).toEqual([]);
  });
});

describe('PinterestProvider.boards errors', () => {
  afterEach(() => {
    delete (global as any).fetch;
  });

  it('raises RefreshToken on a 401 instead of answering "no boards"', async () => {
    mockFetchWithStatus(() => unauthorized);
    await expect(new PinterestProvider().boards('access')).rejects.toBeInstanceOf(
      RefreshToken
    );
  });

  it('fails instead of returning a partial list when a later page keeps failing', async () => {
    const fn = mockFetchWithStatus((url) =>
      new URL(url).searchParams.get('bookmark')
        ? { status: 429, body: { code: 8, message: 'Rate limit exceeded' } }
        : { status: 200, body: { items: [{ id: '1', name: 'First' }], bookmark: 'b1' } }
    );

    await expect(new PinterestProvider().boards('access')).rejects.toBeInstanceOf(
      BadBody
    );
    // page 1, then page 2 tried once and retried three times
    expect(fn).toHaveBeenCalledTimes(5);
  });

  it('fails on a non-retryable error on a later page', async () => {
    const fn = mockFetchWithStatus((url) =>
      new URL(url).searchParams.get('bookmark')
        ? { status: 400, body: { code: 1, message: 'Invalid bookmark' } }
        : { status: 200, body: { items: [{ id: '1', name: 'First' }], bookmark: 'b1' } }
    );

    await expect(new PinterestProvider().boards('access')).rejects.toBeInstanceOf(
      BadBody
    );
    expect(fn).toHaveBeenCalledTimes(2);
  });

  it('returns the full list when a later page succeeds after a 429 retry', async () => {
    let limited = false;
    mockFetchWithStatus((url) => {
      if (!new URL(url).searchParams.get('bookmark')) {
        return { status: 200, body: { items: [{ id: '1', name: 'First' }], bookmark: 'b1' } };
      }
      if (!limited) {
        limited = true;
        return { status: 429, body: { code: 8, message: 'Rate limit exceeded' } };
      }
      return { status: 200, body: { items: [{ id: '2', name: 'Second' }], bookmark: null } };
    });

    expect(await new PinterestProvider().boards('access')).toEqual([
      { id: '1', name: 'First' },
      { id: '2', name: 'Second' },
    ]);
  });
});

describe('PinterestProvider.analytics errors', () => {
  afterEach(() => {
    delete (global as any).fetch;
  });

  it('raises RefreshToken on a 401', async () => {
    mockFetchWithStatus(() => unauthorized);
    await expect(
      new PinterestProvider().analytics('123', 'access', 30)
    ).rejects.toBeInstanceOf(RefreshToken);
  });

  it('still maps the daily metrics on success', async () => {
    mockFetchWithStatus(() => ({
      status: 200,
      body: {
        all: {
          daily_metrics: [
            {
              date: '2026-12-01',
              metrics: {
                PIN_CLICK_RATE: 0.5,
                IMPRESSION: 10,
                PIN_CLICK: 5,
                ENGAGEMENT: 6,
                SAVE: 1,
              },
            },
          ],
        },
      },
    }));

    const result = await new PinterestProvider().analytics('123', 'access', 30);
    expect(result.map((r) => [r.label, r.data[0].total])).toEqual([
      ['Pin click rate', 0.5],
      ['Impressions', 10],
      ['Pin Clicks', 5],
      ['Engagement', 6],
      ['Saves', 1],
    ]);
  });
});

describe('PinterestProvider.postPending with a video', () => {
  const saved = process.env.PINTEREST_API_BASE;

  beforeEach(() => {
    process.env.PINTEREST_API_BASE = SANDBOX;
  });

  afterEach(() => {
    delete (global as any).fetch;
    jest.restoreAllMocks();
    if (saved === undefined) delete process.env.PINTEREST_API_BASE;
    else process.env.PINTEREST_API_BASE = saved;
  });

  const videoPost = [
    {
      id: 'post-1',
      message: 'Test Pin published from Postaryx',
      settings: { board: '1', title: 'Test', link: 'https://postaryx.com' },
      media: [
        { path: 'https://app.postaryx.com/uploads/clip.mp4' },
        { path: 'https://app.postaryx.com/uploads/cover.png' },
      ],
    },
  ];

  it('registers the upload with POST /v5/media and uploads the file', async () => {
    const fn = mockFetchWithStatus(() => ({
      status: 201,
      body: {
        media_id: 'm1',
        upload_url: 'https://pinterest-media-upload.s3.amazonaws.com/',
        upload_parameters: { key: 'uploads/m1', policy: 'p' },
      },
    }));
    const axios = {
      get: jest.fn(async () => ({ data: 'video-bytes' })),
      post: jest.fn(async () => ({})),
    };
    const provider = new PinterestProvider();
    jest.spyOn(provider as any, 'getSsrfSafeAxios').mockReturnValue(axios);

    const [result] = await provider.postPending(
      'post-1',
      'access',
      videoPost as any
    );

    expect(fn).toHaveBeenCalledTimes(1);
    const [url, init] = fn.mock.calls[0];
    expect(url).toBe(`${SANDBOX}/v5/media`);
    expect(init.method).toBe('POST');
    expect(JSON.parse(String(init.body))).toEqual({ media_type: 'video' });
    expect((init.headers as Record<string, string>).Authorization).toBe(
      'Bearer access'
    );

    expect(axios.get).toHaveBeenCalledWith(
      'https://app.postaryx.com/uploads/clip.mp4',
      { responseType: 'stream' }
    );
    expect(axios.post).toHaveBeenCalledWith(
      'https://pinterest-media-upload.s3.amazonaws.com/',
      expect.anything()
    );

    // Nothing is published yet: the Pin is created later by finalizePost.
    expect(result).toMatchObject({
      id: 'post-1',
      status: 'pending',
      pendingData: {
        mediaId: 'm1',
        coverPath: 'https://app.postaryx.com/uploads/cover.png',
        settings: { board: '1' },
      },
    });
  });

  it('raises RefreshToken when the upload registration gets a 401', async () => {
    mockFetchWithStatus(() => unauthorized);
    const axios = { get: jest.fn(), post: jest.fn() };
    const provider = new PinterestProvider();
    jest.spyOn(provider as any, 'getSsrfSafeAxios').mockReturnValue(axios);

    await expect(
      provider.postPending('post-1', 'access', videoPost as any)
    ).rejects.toBeInstanceOf(RefreshToken);
    expect(axios.get).not.toHaveBeenCalled();
  });
});
