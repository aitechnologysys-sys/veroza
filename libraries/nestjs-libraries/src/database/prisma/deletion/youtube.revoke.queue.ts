import { Injectable, Optional } from '@nestjs/common';
import { ioRedis } from '@gitroom/nestjs-libraries/redis/redis.service';

/** Only the Redis calls the queue makes, so tests can supply a fake. */
export interface RevokeQueueRedis {
  set(key: string, value: string, mode: 'EX', seconds: number): Promise<unknown>;
  get(key: string): Promise<string | null>;
  ttl(key: string): Promise<number>;
  del(...keys: string[]): Promise<number>;
  scan(
    cursor: string,
    matchToken: 'MATCH',
    pattern: string,
    countToken: 'COUNT',
    count: number
  ): Promise<[string, string[]]>;
}

export type QueuedRevoke = {
  integrationId: string;
  /** The refresh (or access) token to revoke with. */
  token: string;
  /** The Google account id, for the shared-grant check at retry time. */
  rootInternalId: string | null;
  /** Seconds until Redis drops the entry. */
  ttlSeconds: number;
};

const PREFIX = 'youtube:revoke-retry:';
const SCAN_COUNT = 100;
const MAX_ITERATIONS = 1000;

/**
 * Revokes Google could not accept, waiting to be retried.
 *
 * When a YouTube channel is deleted and Google cannot be reached, the
 * database is erased anyway; only the token needed to retry the revoke is
 * kept, here, under a TTL (YOUTUBE_REVOKE_RETRY_DAYS). Redis is not part of
 * the backups (`backup.sh` dumps Postgres and uploads), so no backup ever
 * holds a token of a deleted channel.
 *
 * Production Redis evicts least-recently-used keys at its memory cap, so an
 * entry can vanish early. That ends the retries sooner, nothing worse: the
 * data is already gone.
 */
@Injectable()
export class YouTubeRevokeQueue {
  // `RevokeQueueRedis` is an interface, so Nest cannot resolve it;
  // `@Optional()` injects undefined and the shared client applies.
  constructor(
    @Optional() private readonly redis: RevokeQueueRedis = ioRedis as any
  ) {}

  async add(
    integrationId: string,
    entry: { token: string; rootInternalId: string | null },
    ttlSeconds: number
  ) {
    await this.redis.set(
      `${PREFIX}${integrationId}`,
      JSON.stringify(entry),
      'EX',
      ttlSeconds
    );
  }

  async list(): Promise<QueuedRevoke[]> {
    const keys = new Set<string>();
    let cursor = '0';
    for (let i = 0; i < MAX_ITERATIONS; i++) {
      const [next, batch] = await this.redis.scan(
        cursor,
        'MATCH',
        `${PREFIX}*`,
        'COUNT',
        SCAN_COUNT
      );
      batch.forEach((key) => keys.add(key));
      cursor = next;
      if (cursor === '0') break;
    }

    const entries: QueuedRevoke[] = [];
    for (const key of keys) {
      const [raw, ttlSeconds] = await Promise.all([
        this.redis.get(key),
        this.redis.ttl(key),
      ]);
      if (!raw) continue; // expired between scan and get
      try {
        const { token, rootInternalId } = JSON.parse(raw);
        if (typeof token === 'string' && token) {
          entries.push({
            integrationId: key.slice(PREFIX.length),
            token,
            rootInternalId: rootInternalId ?? null,
            ttlSeconds,
          });
        }
      } catch {
        await this.redis.del(key);
      }
    }
    return entries;
  }

  async remove(integrationId: string) {
    await this.redis.del(`${PREFIX}${integrationId}`);
  }
}
