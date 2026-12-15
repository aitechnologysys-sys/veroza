/**
 * Bluesky publishing, driven the way postWorkflowV112 drives it:
 * postPending → checkPostStatus → finalizePost until completed. The video
 * service answers are the real shapes captured from the live Bluesky video
 * service on 15 Dec 2026.
 */
import 'reflect-metadata';
import { AtpAgent, RichText } from '@atproto/api';
import { Integration } from '@prisma/client';
import { BadBody } from '@gitroom/nestjs-libraries/integrations/social.abstract';
import { BlueskyProvider } from '@gitroom/nestjs-libraries/integrations/social/bluesky.provider';
import { PostDetails } from '@gitroom/nestjs-libraries/integrations/social/social.integrations.interface';

jest.mock('@atproto/api', () => ({
  AtpAgent: jest.fn(),
  BskyAgent: jest.fn(),
  RichText: jest.fn(),
}));
jest.mock('@gitroom/helpers/utils/timer', () => ({
  timer: jest.fn().mockResolvedValue(undefined),
}));
jest.mock('sharp', () =>
  jest.fn(() => ({ metadata: async () => ({ width: 640, height: 480 }) }))
);
jest.mock(
  '@gitroom/nestjs-libraries/dtos/webhooks/ssrf.safe.dispatcher',
  () => ({
    ...jest.requireActual(
      '@gitroom/nestjs-libraries/dtos/webhooks/ssrf.safe.dispatcher'
    ),
    getSsrfSafeAxios: () => ({
      get: async () => ({ data: Buffer.from('img') }),
    }),
    getSsrfSafeDispatcher: () => undefined,
  })
);

const VIDEO_URL = 'https://app.postaryx.com/uploads/clip.mp4';
const IMAGE_URL = 'https://app.postaryx.com/uploads/photo.png';
const VIDEO_BLOB = {
  $type: 'blob',
  ref: { $link: 'bafkvideo' },
  mimeType: 'video/mp4',
  size: 10,
};
const integration = { internalId: 'did:plc:me' } as Integration;

let uploadAnswer: { status: number; body: string };
let jobStatus: jest.Mock;
let agent: any;
let fetchSpy: jest.SpyInstance;

const answer = (status: number, body: unknown) => {
  uploadAnswer = {
    status,
    body: typeof body === 'string' ? body : JSON.stringify(body),
  };
};
const uploadCalls = () =>
  fetchSpy.mock.calls.filter(([url]) =>
    String(url).includes('app.bsky.video.uploadVideo')
  );
const videoServiceCalls = () =>
  fetchSpy.mock.calls.filter(([url]) => String(url).includes('video.bsky.app'))
    .length + jobStatus.mock.calls.length;

const post = (media: { path: string }[] = []): PostDetails =>
  ({ id: 'post-1', message: 'Hello Bluesky', settings: {}, media } as any);

// What the workflow does with the provider, bounded like maxPendingChecks.
const publish = async (provider: BlueskyProvider, details: PostDetails) => {
  const [pending] = await provider.postPending(
    'post-1',
    'token',
    [details],
    integration
  );
  let pendingData = pending.pendingData;
  for (let check = 0; check < 10; check++) {
    let result = await provider.checkPostStatus(
      'token',
      pendingData,
      integration
    );
    if (result.status === 'ready') {
      result = await provider.finalizePost(
        'token',
        result.pendingData,
        integration
      );
    }
    if (result.status === 'completed') {
      return { pending, result };
    }
    pendingData = result.pendingData;
  }
  throw new Error('never completed');
};

beforeEach(() => {
  jest.spyOn(console, 'log').mockImplementation(() => undefined);
  answer(200, {
    did: 'did:plc:me',
    jobId: 'job-1',
    state: 'JOB_STATE_CREATED',
  });
  jobStatus = jest.fn().mockResolvedValue({
    data: {
      jobStatus: {
        jobId: 'job-1',
        state: 'JOB_STATE_COMPLETED',
        blob: VIDEO_BLOB,
      },
    },
  });
  (AtpAgent as unknown as jest.Mock).mockImplementation(() => ({
    app: { bsky: { video: { getJobStatus: jobStatus } } },
  }));
  (RichText as unknown as jest.Mock).mockImplementation(({ text }) => ({
    text,
    facets: [],
    detectFacets: async () => undefined,
  }));
  agent = {
    session: { did: 'did:plc:me' },
    dispatchUrl: new URL('https://pds.example'),
    com: {
      atproto: {
        server: { getServiceAuth: async () => ({ data: { token: 'svc' } }) },
      },
    },
    uploadBlob: jest.fn(async () => ({ data: { blob: 'image-blob' } })),
    post: jest.fn(async () => ({
      uri: 'at://did:plc:me/app.bsky.feed.post/abc',
      cid: 'cid',
    })),
    getPostThread: jest.fn(async () => ({
      data: { thread: { post: { cid: 'parent-cid', record: {} } } },
    })),
  };
  jest
    .spyOn(BlueskyProvider.prototype as any, 'getAgent')
    .mockResolvedValue(agent);
  fetchSpy = jest.spyOn(global, 'fetch').mockImplementation((async (
    url: any,
    init?: any
  ) => {
    if (String(url).includes('app.bsky.video.uploadVideo')) {
      return new Response(uploadAnswer.body, { status: uploadAnswer.status });
    }
    if (init?.method === 'HEAD') {
      return new Response(null, {
        status: 200,
        headers: { 'content-length': '10' },
      });
    }
    return new Response('0123456789', { status: 200 });
  }) as any);
});

afterEach(() => jest.restoreAllMocks());

describe('BlueskyProvider publishing (today, guarded)', () => {
  it('postPending keeps the jobId of an accepted upload and uploads once', async () => {
    const { pending, result } = await publish(
      new BlueskyProvider(),
      post([{ path: VIDEO_URL }])
    );

    expect(pending.pendingData.jobId).toBe('job-1');
    expect(uploadCalls()).toHaveLength(1);
    expect(result.status).toBe('completed');
    expect(agent.post).toHaveBeenCalledWith(
      expect.objectContaining({
        embed: { $type: 'app.bsky.embed.video', video: VIDEO_BLOB },
      })
    );
  });

  it('a repeat upload (409 already_exists) reuses the original job and finalize posts the video', async () => {
    answer(409, {
      did: 'did:plc:me',
      error: 'already_exists',
      jobId: 'job-1',
      message: 'Video already processed',
      state: 'JOB_STATE_COMPLETED',
    });

    const { pending, result } = await publish(
      new BlueskyProvider(),
      post([{ path: VIDEO_URL }])
    );

    expect(pending.pendingData.jobId).toBe('job-1');
    expect(jobStatus).toHaveBeenCalledWith({ jobId: 'job-1' });
    expect(uploadCalls()).toHaveLength(1);
    expect(result).toEqual(
      expect.objectContaining({
        status: 'completed',
        postId: 'at://did:plc:me/app.bsky.feed.post/abc',
        releaseURL: 'https://bsky.app/profile/did:plc:me/post/abc',
      })
    );
    expect(agent.post).toHaveBeenCalledWith(
      expect.objectContaining({
        embed: { $type: 'app.bsky.embed.video', video: VIDEO_BLOB },
      })
    );
  });

  it('a text post publishes without calling the video service', async () => {
    const { pending, result } = await publish(new BlueskyProvider(), post());

    expect(pending.pendingData.jobId).toBe('');
    expect(result.status).toBe('completed');
    expect(videoServiceCalls()).toBe(0);
    expect(agent.post.mock.calls[0][0]).not.toHaveProperty('embed');
  });

  it('an image post publishes with the images embed and no video upload', async () => {
    const { result } = await publish(
      new BlueskyProvider(),
      post([{ path: IMAGE_URL }])
    );

    expect(result.status).toBe('completed');
    expect(videoServiceCalls()).toBe(0);
    expect(agent.uploadBlob).toHaveBeenCalledTimes(1);
    expect(agent.post.mock.calls[0][0].embed).toEqual({
      $type: 'app.bsky.embed.images',
      images: [
        {
          alt: '',
          image: 'image-blob',
          aspectRatio: { width: 640, height: 480 },
        },
      ],
    });
  });

  it('comment() with a video uploads it once and replies with the video embed', async () => {
    const [reply] = await new BlueskyProvider().comment(
      'did:plc:me',
      'at://did:plc:me/app.bsky.feed.post/root',
      undefined,
      'token',
      [post([{ path: VIDEO_URL }])],
      integration
    );

    expect(reply.status).toBe('completed');
    expect(uploadCalls()).toHaveLength(1);
    expect(agent.post).toHaveBeenCalledWith(
      expect.objectContaining({
        embed: { $type: 'app.bsky.embed.video', video: VIDEO_BLOB },
      })
    );
  });

  it('checkPostStatus fails the post when the video job failed', async () => {
    jobStatus.mockResolvedValue({
      data: { jobStatus: { jobId: 'job-1', state: 'JOB_STATE_FAILED' } },
    });

    await expect(
      new BlueskyProvider().checkPostStatus(
        'token',
        {
          jobId: 'job-1',
          message: 'Hello',
          media: [{ path: VIDEO_URL }],
        } as any,
        integration
      )
    ).rejects.toBeInstanceOf(BadBody);
  });
});
