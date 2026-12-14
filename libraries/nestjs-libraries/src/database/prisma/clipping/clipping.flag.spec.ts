import 'reflect-metadata';

// The injected services pull in ESM-only packages the unit Jest config cannot
// load; these tests stop before any of them is used.
const stub = (name: string) => ({ [name]: class {} });
jest.mock('@gitroom/nestjs-libraries/database/prisma/posts/posts.service', () => stub('PostsService'));
jest.mock('@gitroom/nestjs-libraries/database/prisma/integrations/integration.service', () => stub('IntegrationService'));
jest.mock('@gitroom/nestjs-libraries/database/prisma/organizations/organization.service', () => stub('OrganizationService'));
jest.mock('@gitroom/nestjs-libraries/database/prisma/subscriptions/subscription.service', () => stub('SubscriptionService'));
jest.mock('@gitroom/nestjs-libraries/database/prisma/media/media.service', () => stub('MediaService'));
jest.mock('@gitroom/nestjs-libraries/openai/openai.service', () => stub('OpenaiService'));
jest.mock('@gitroom/nestjs-libraries/deepgram/deepgram.service', () => stub('DeepgramService'));

import { UploadFactory } from '@gitroom/nestjs-libraries/upload/upload.factory';

// everything clipping needs, so only the flag decides
const CONFIGURED = {
  STORAGE_PROVIDER: 'cloudflare',
  RUNPOD_API_KEY: 'k',
  RUNPOD_INGEST_ENDPOINT_ID: 'i',
  RUNPOD_CLIPPER_ENDPOINT_ID: 'c',
  DEEPGRAM_API_KEY: 'd',
  OPENAI_API_KEY: 'o',
};

describe('clipping follows POSTARYX_ENABLE_CLIPPING', () => {
  const env = { ...process.env };
  beforeEach(() => {
    Object.assign(process.env, CONFIGURED);
    delete process.env.POSTARYX_ENABLE_CLIPPING;
  });
  afterEach(() => {
    process.env = { ...env };
  });

  it('off (unset), fully configured: no clipping tool, widget or media job is offered', () => {
    expect(UploadFactory.clippingEnabled()).toBe(false);
  });

  it('on, fully configured: available as before', () => {
    process.env.POSTARYX_ENABLE_CLIPPING = 'true';
    expect(UploadFactory.clippingEnabled()).toBe(true);
  });

  describe('ClippingService', () => {
    const load = () =>
      require('@gitroom/nestjs-libraries/database/prisma/clipping/clipping.service') as typeof import('@gitroom/nestjs-libraries/database/prisma/clipping/clipping.service');
    const repository = {
      getClippingById: jest.fn(async () => ({ id: 'c-1' })),
      getClipById: jest.fn(async () => ({ id: 'clip-1', end: 10 })),
    };
    const build = () => {
      const { ClippingService } = load();
      return new ClippingService(
        repository as any,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        {} as any
      );
    };

    it('off: starting a clipping is refused (404) before anything else', async () => {
      await expect(
        build().startClipping({ id: 'org-1' } as any, {
          url: 'https://www.youtube.com/watch?v=abc',
        } as any)
      ).rejects.toMatchObject({ status: 404 });
    });

    it.each(['submitAnalyse', 'submitClipFetch', 'submitClipRender'] as const)(
      'off: a running job stops at %s, before any download or render',
      async (method) => {
        const { ClippingStop } = load();
        const service = build();
        await expect(service[method]('id-1')).rejects.toBeInstanceOf(ClippingStop);
        expect(repository.getClippingById).not.toHaveBeenCalled();
        expect(repository.getClipById).not.toHaveBeenCalled();
      }
    );
  });
});
