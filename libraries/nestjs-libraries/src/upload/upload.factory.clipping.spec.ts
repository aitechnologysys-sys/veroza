import { UploadFactory } from '@gitroom/nestjs-libraries/upload/upload.factory';

// Every key clipping needs, so only the flag decides.
const CLIPPING_KEYS = {
  STORAGE_PROVIDER: 'cloudflare',
  RUNPOD_API_KEY: 'rp',
  RUNPOD_ENDPOINT_ID: 'media',
  RUNPOD_INGEST_ENDPOINT_ID: 'ingest',
  RUNPOD_CLIPPER_ENDPOINT_ID: 'clipper',
  DEEPGRAM_API_KEY: 'dg',
  OPENAI_API_KEY: 'oa',
};
const VARS = [...Object.keys(CLIPPING_KEYS), 'CLIPPING_ENABLED'];

describe('clipping switch', () => {
  const saved = Object.fromEntries(VARS.map((name) => [name, process.env[name]]));
  beforeEach(() => Object.assign(process.env, CLIPPING_KEYS));
  afterAll(() => {
    for (const name of VARS) {
      if (saved[name] === undefined) delete process.env[name];
      else process.env[name] = saved[name];
    }
  });

  it('clipping needs its flag', () => {
    delete process.env.CLIPPING_ENABLED;
    expect(UploadFactory.clippingEnabled()).toBe(false);
    expect(UploadFactory.createIngestProcessor()).toBeNull();

    process.env.CLIPPING_ENABLED = 'true';
    expect(UploadFactory.clippingEnabled()).toBe(true);
  });

  it('the media processor does not depend on the clipping flag', () => {
    delete process.env.CLIPPING_ENABLED;
    expect(UploadFactory.processorEnabled()).toBe(true);
  });
});
