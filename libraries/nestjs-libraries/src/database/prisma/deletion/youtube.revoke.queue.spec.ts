import { YouTubeRevokeQueue } from '@gitroom/nestjs-libraries/database/prisma/deletion/youtube.revoke.queue';

const fakeRedis = () => {
  const data = new Map<string, { value: string; ttl: number }>();
  return {
    data,
    set: jest.fn(async (key: string, value: string, _mode: 'EX', ttl: number) => {
      data.set(key, { value, ttl });
      return 'OK';
    }),
    get: jest.fn(async (key: string) => data.get(key)?.value ?? null),
    ttl: jest.fn(async (key: string) => data.get(key)?.ttl ?? -2),
    del: jest.fn(async (...keys: string[]) => keys.filter((k) => data.delete(k)).length),
    // Two pages, to prove the cursor is followed.
    scan: jest.fn(async (cursor: string) => {
      const keys = [...data.keys()].filter((k) => k.startsWith('youtube:revoke-retry:'));
      return cursor === '0' ? ['7', keys.slice(0, 1)] : ['0', keys.slice(1)];
    }),
  };
};

describe('YouTubeRevokeQueue', () => {
  it('stores the token with a TTL and lists it back', async () => {
    const redis = fakeRedis();
    const queue = new YouTubeRevokeQueue(redis as any);

    await queue.add('int-1', { token: 'rt-1', rootInternalId: 'g-1' }, 432000);
    await queue.add('int-2', { token: 'rt-2', rootInternalId: null }, 100);

    expect(redis.set).toHaveBeenCalledWith(
      'youtube:revoke-retry:int-1',
      JSON.stringify({ token: 'rt-1', rootInternalId: 'g-1' }),
      'EX',
      432000
    );
    await expect(queue.list()).resolves.toEqual([
      { integrationId: 'int-1', token: 'rt-1', rootInternalId: 'g-1', ttlSeconds: 432000 },
      { integrationId: 'int-2', token: 'rt-2', rootInternalId: null, ttlSeconds: 100 },
    ]);
  });

  it('removes an entry', async () => {
    const redis = fakeRedis();
    const queue = new YouTubeRevokeQueue(redis as any);
    await queue.add('int-1', { token: 'rt', rootInternalId: null }, 10);

    await queue.remove('int-1');

    await expect(queue.list()).resolves.toEqual([]);
  });

  it('drops a corrupt entry instead of failing the pass', async () => {
    const redis = fakeRedis();
    redis.data.set('youtube:revoke-retry:bad', { value: 'not json', ttl: 10 });
    const queue = new YouTubeRevokeQueue(redis as any);

    await expect(queue.list()).resolves.toEqual([]);
    expect(redis.data.size).toBe(0);
  });
});
