import {
  YouTubeDataDeletionService,
  isGrantRejected,
} from '@gitroom/nestjs-libraries/database/prisma/deletion/youtube.data.deletion.service';

const NOW = new Date('2026-12-11T00:00:00Z');

/** What purgeIntegration gets to delete the channel's publish notices. */
const VIDEO_NOTICES = {
  organizationId: 'org-1',
  videoRefs: ['dQw4w9WgXcQ', 'https://www.youtube.com/watch?v=dQw4w9WgXcQ'],
  // Read before the scrub, to find the notices that name the channel.
  channelName: 'My Channel',
};

const youtubeRow = (over: Record<string, any> = {}) => ({
  id: 'int-1',
  organizationId: 'org-1',
  providerIdentifier: 'youtube',
  name: 'My Channel',
  internalId: 'UC123',
  token: 'access-token',
  refreshToken: 'refresh-token',
  deletedAt: null,
  ...over,
});

const googleError = (error: string, subtype?: string) =>
  Object.assign(new Error(error), {
    response: { data: { error, ...(subtype ? { error_subtype: subtype } : {}) } },
  });

const makeRepo = (rows: any[] = [youtubeRow()]) => {
  const store = new Map(rows.map((r) => [r.id, { ...r }]));
  const calls: string[] = [];
  return {
    store,
    calls,
    findIntegration: jest.fn(async (id: string) => store.get(id) ?? null),
    findOrganizationIntegrationIds: jest.fn(async (org: string) =>
      [...store.values()]
        .filter((r) => r.organizationId === org && r.providerIdentifier === 'youtube')
        .map((r) => r.id)
    ),
    findPendingPurge: jest.fn(async () => [] as string[]),
    findActive: jest.fn(async () => [] as any[]),
    getPostIds: jest.fn(async () => ['post-1', 'post-2']),
    getVideoRefs: jest.fn(async () => [
      'dQw4w9WgXcQ',
      'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
    ]),
    deleteYouTubeNotifications: jest.fn(async () => ({ count: 2 })),
    purgeIntegration: jest.fn(async (id: string) => {
      calls.push(`purge:${id}`);
      const row = store.get(id)!;
      Object.assign(row, {
        name: 'Deleted channel',
        internalId: 'deleted_abc',
        token: '',
        refreshToken: null,
      });
    }),
    deleteChatMessagesMentioning: jest.fn(async (_org: string, id: string) => {
      calls.push(`chat:${id}`);
      return 0;
    }),
    deleteChatHistory: jest.fn(async () => undefined),
    updateFromProbe: jest.fn(async () => ({ count: 1 })),
    flagForReconnect: jest.fn(async () => true),
    deleteErrorsBefore: jest.fn(async () => ({ count: 3 })),
    findStaleMetadata: jest.fn(async () => [] as string[]),
    findExpiredReconnects: jest.fn(async () => [] as string[]),
    findMetadataWarnings: jest.fn(async () => [] as any[]),
    markMetadataWarned: jest.fn(async () => true),
    countConnected: jest.fn(async () => 100),
    countConnectedWorkspaces: jest.fn(async () => 100),
    // A channel not in the store stands for its own Workspace.
    countWorkspaces: jest.fn(
      async (ids: string[]) =>
        new Set(ids.map((id) => store.get(id)?.organizationId ?? `org-of-${id}`)).size
    ),
    clearReconnectFlag: jest.fn(async () => true),
    findFlaggedWithoutWindow: jest.fn(async () => [] as any[]),
    findStuckPickedChannels: jest.fn(async () => [] as any[]),
    moveStuckChannelToReconnect: jest.fn(async () => true),
    startReconnectWindow: jest.fn(async () => true),
    sharesGrantWithLiveChannel: jest.fn(async () => false),
    pictureUsedElsewhere: jest.fn(async () => false),
    getStoredVideoIds: jest.fn(async () => [] as string[]),
    markVideosRefreshed: jest.fn(async () => ({ count: 0 })),
    clearVideos: jest.fn(async () => undefined),
    clearUnrefreshedVideos: jest.fn(async () => ({ count: 0 })),
    retire: jest.fn(async (id: string) => {
      calls.push(`retire:${id}`);
      const row = store.get(id)!;
      if (!row.deletedAt) row.deletedAt = new Date();
      return { count: 1 };
    }),
  };
};

const failingRevoke = (status: number, code?: string) =>
  jest.fn(async () => {
    throw Object.assign(new Error(`revoke failed ${status}`), { status, code });
  });

const daysBefore = (days: number) => new Date(NOW.getTime() - days * 24 * 60 * 60 * 1000);

const makeProvider = (over: Record<string, any> = {}) => ({
  revokeToken: jest.fn(async () => undefined),
  refreshToken: jest.fn(async () => ({
    accessToken: 'new-access',
    refreshToken: 'refresh-token',
    expiresIn: 3600,
  })),
  fetchPageInformation: jest.fn(async () => ({
    name: 'Renamed Channel',
    picture: 'https://yt3.example/new.jpg',
    username: '@renamed',
  })),
  ...over,
});

const makeCache = (truncated = false) => ({
  clearIntegrationAnalytics: jest.fn(async () => ({
    scanned: 2,
    deleted: 2,
    truncated,
  })),
});

/** In-memory stand-in for YouTubeRevokeQueue. */
const makeQueue = (entries: any[] = []) => {
  const store = new Map<string, any>(entries.map((e) => [e.integrationId, { ...e }]));
  return {
    store,
    add: jest.fn(async (integrationId: string, entry: any, ttlSeconds: number) => {
      store.set(integrationId, { integrationId, ...entry, ttlSeconds });
    }),
    list: jest.fn(async () => [...store.values()]),
    remove: jest.fn(async (integrationId: string) => {
      store.delete(integrationId);
    }),
  };
};

/** Stand-in for YouTubePostWorkflows (Temporal). */
const makeWorkflows = (stopped = 0) => ({
  stop: jest.fn(async () => ({ stopped, failed: 0 })),
});

const build = (
  repo: any,
  provider: any = makeProvider(),
  cache: any = makeCache(),
  queue: any = makeQueue(),
  workflows: any = makeWorkflows()
) =>
  new YouTubeDataDeletionService(
    repo,
    { getSocialIntegration: jest.fn(() => provider) } as any,
    cache,
    workflows,
    undefined,
    queue
  );

describe('isGrantRejected', () => {
  it('treats invalid_grant, revoked or expired alike, as rejected', () => {
    expect(isGrantRejected(googleError('invalid_grant'))).toBe(true);
  });

  it('treats invalid_rapt (Workspace re-auth) as rejected too', () => {
    expect(isGrantRejected(googleError('invalid_grant', 'invalid_rapt'))).toBe(true);
  });

  it('ignores network and other errors', () => {
    expect(isGrantRejected(new Error('ECONNRESET'))).toBe(false);
    expect(isGrantRejected(undefined)).toBe(false);
  });
});

describe('YouTubeDataDeletionService.deleteYouTubeData', () => {
  it('revokes with the refresh token, then deletes every store', async () => {
    const repo = makeRepo();
    const provider = makeProvider();
    const cache = makeCache();
    const service = build(repo, provider, cache);

    const result = await service.deleteYouTubeData('int-1', 'disconnect');

    expect(result).toEqual({ deleted: true, revoked: true });
    // The refresh token, not the hour-long access token.
    expect(provider.revokeToken).toHaveBeenCalledWith('refresh-token');
    expect(repo.purgeIntegration).toHaveBeenCalledWith('int-1', ['post-1', 'post-2'], VIDEO_NOTICES);
    expect(repo.deleteChatMessagesMentioning).toHaveBeenCalledWith('org-1', 'int-1');
    expect(cache.clearIntegrationAnalytics).toHaveBeenCalledWith('org-1', 'int-1', [
      'post-1',
      'post-2',
    ]);
  });

  it('stops the open post workflows of the deleted posts, after the database purge', async () => {
    const repo = makeRepo();
    const workflows = makeWorkflows(2);
    workflows.stop.mockImplementation(async () => {
      repo.calls.push('stopWorkflows');
      return { stopped: 2, failed: 0 };
    });
    repo.purgeIntegration.mockImplementation(async () => {
      repo.calls.push('purge');
    });

    await build(repo, makeProvider(), makeCache(), makeQueue(), workflows).deleteYouTubeData(
      'int-1',
      'reconnect_expired'
    );

    expect(workflows.stop).toHaveBeenCalledWith('org-1', ['post-1', 'post-2']);
    expect(repo.calls.indexOf('purge')).toBeLessThan(repo.calls.indexOf('stopWorkflows'));
  });

  it('revokes before scrubbing, while the token still exists', async () => {
    const repo = makeRepo();
    const order: string[] = [];
    const provider = makeProvider({
      revokeToken: jest.fn(async () => {
        order.push('revoke');
      }),
    });
    repo.purgeIntegration.mockImplementation(async () => {
      order.push('purge');
    });

    await build(repo, provider).deleteYouTubeData('int-1', 'disconnect');

    expect(order).toEqual(['revoke', 'purge']);
  });

  it('falls back to the access token when there is no refresh token', async () => {
    const repo = makeRepo([youtubeRow({ refreshToken: null })]);
    const provider = makeProvider();

    await build(repo, provider).deleteYouTubeData('int-1', 'disconnect');

    expect(provider.revokeToken).toHaveBeenCalledWith('access-token');
  });

  it.each(['invalid_token', 'invalid_grant'])(
    'counts a 400 %s from Google (already revoked) as revoked and deletes',
    async (code) => {
      const repo = makeRepo();
      const provider = makeProvider({ revokeToken: failingRevoke(400, code) });

      const result = await build(repo, provider).deleteYouTubeData('int-1', 'disconnect');

      expect(result).toEqual({ deleted: true, revoked: true });
      expect(repo.purgeIntegration).toHaveBeenCalled();
    }
  );


  it('is idempotent: a tombstoned row is left alone', async () => {
    const repo = makeRepo();
    const provider = makeProvider();
    const service = build(repo, provider);

    await service.deleteYouTubeData('int-1', 'disconnect');
    const second = await service.deleteYouTubeData('int-1', 'safety_net');

    expect(second).toEqual({ deleted: false, revoked: false });
    expect(repo.purgeIntegration).toHaveBeenCalledTimes(1);
    expect(provider.revokeToken).toHaveBeenCalledTimes(1);
  });

  it('ignores integrations of other providers', async () => {
    const repo = makeRepo([youtubeRow({ providerIdentifier: 'linkedin' })]);

    const result = await build(repo).deleteYouTubeData('int-1', 'disconnect');

    expect(result.deleted).toBe(false);
    expect(repo.purgeIntegration).not.toHaveBeenCalled();
  });

  it('ignores an unknown id', async () => {
    const repo = makeRepo([]);
    expect(await build(repo).deleteYouTubeData('nope', 'disconnect')).toEqual({
      deleted: false,
      revoked: false,
    });
  });

  it('logs, and does not fail, when the analytics cache sweep is cut short (the keys expire within an hour)', async () => {
    const repo = makeRepo();
    const service = build(repo, makeProvider(), makeCache(true));
    const warn = jest.spyOn((service as any)._logger, 'warn').mockImplementation(() => undefined);

    await expect(service.deleteYouTubeData('int-1', 'disconnect')).resolves.toMatchObject({
      deleted: true,
    });

    expect(JSON.parse(warn.mock.calls[0][0] as string)).toMatchObject({
      event: 'youtube_cache_cleanup_incomplete',
      integrationId: 'int-1',
    });
  });

  it('does not scrub when the chat cleanup fails, so the row stays retryable', async () => {
    const repo = makeRepo();
    repo.deleteChatMessagesMentioning.mockRejectedValue(new Error('connection lost'));

    await expect(build(repo).deleteYouTubeData('int-1', 'disconnect')).rejects.toThrow(
      'connection lost'
    );
    expect(repo.purgeIntegration).not.toHaveBeenCalled();
  });

  it('tolerates a missing Mastra table', async () => {
    const repo = makeRepo();
    repo.deleteChatMessagesMentioning.mockRejectedValue(
      Object.assign(new Error('relation "mastra_messages" does not exist'), {
        meta: { code: '42P01' },
      })
    );

    const result = await build(repo).deleteYouTubeData('int-1', 'disconnect');

    expect(result.deleted).toBe(true);
  });
});

describe('YouTubeDataDeletionService.deleteYouTubeDataForOrganization', () => {
  it('deletes every YouTube channel of the organization', async () => {
    const repo = makeRepo([
      youtubeRow({ id: 'a' }),
      youtubeRow({ id: 'b' }),
      youtubeRow({ id: 'c', organizationId: 'other' }),
    ]);

    const result = await build(repo).deleteYouTubeDataForOrganization(
      'org-1',
      'account_deletion'
    );

    expect(result).toEqual({ total: 2, deleted: 2 });
    expect(repo.store.get('c')!.name).toBe('My Channel');
  });

  it('attempts every channel, then reports the failure', async () => {
    const repo = makeRepo([youtubeRow({ id: 'a' }), youtubeRow({ id: 'b' })]);
    repo.purgeIntegration.mockImplementationOnce(async () => {
      throw new Error('db down');
    });

    await expect(
      build(repo).deleteYouTubeDataForOrganization('org-1', 'account_deletion')
    ).rejects.toThrow('db down');
    expect(repo.purgeIntegration).toHaveBeenCalledTimes(2);
  });
});

describe('YouTubeDataDeletionService.runDailyPurge', () => {
  it('purges pending rows, with pickers abandoned for a day, and expired reconnects after 7 days', async () => {
    const repo = makeRepo([
      youtubeRow({ deletedAt: new Date('2026-12-01') }),
      youtubeRow({ id: 'int-2' }),
    ]);
    repo.findPendingPurge.mockResolvedValue(['int-1']);
    repo.findExpiredReconnects.mockResolvedValue(['int-2']);

    const result = await build(repo).runDailyPurge(NOW);

    expect(repo.findPendingPurge).toHaveBeenCalledWith(new Date('2026-12-10T00:00:00Z'));
    expect(repo.findExpiredReconnects).toHaveBeenCalledWith(new Date('2026-12-04T00:00:00Z'));
    expect(result.purged).toBe(2);
    expect(result.expiredReconnects).toBe(1);
  });

  it('deletes stored API responses older than 24 days', async () => {
    const repo = makeRepo();

    const result = await build(repo).runDailyPurge(NOW);

    expect(repo.deleteErrorsBefore).toHaveBeenCalledWith(new Date('2026-11-17T00:00:00Z'));
    expect(result.errorsDeleted).toBe(3);
  });

  it('deletes notifications quoting YouTube video links, with the 24-day cutoff', async () => {
    const repo = makeRepo();

    const result = await build(repo).runDailyPurge(NOW);

    expect(repo.deleteYouTubeNotifications).toHaveBeenCalledWith(
      new Date('2026-11-17T00:00:00Z')
    );
    expect(result.notificationsDeleted).toBe(2);
  });

  it('refreshes channel metadata for connected channels', async () => {
    const repo = makeRepo();
    repo.findActive.mockResolvedValue([
      { id: 'int-1', organizationId: 'org-1', internalId: 'UC123', refreshToken: 'refresh-token' },
    ]);
    const provider = makeProvider();

    const result = await build(repo, provider).runDailyPurge(NOW);

    expect(provider.fetchPageInformation).toHaveBeenCalledWith('new-access', { id: 'UC123' });
    expect(repo.updateFromProbe).toHaveBeenCalledWith(
      'int-1',
      expect.objectContaining({
        token: 'new-access',
        name: 'Renamed Channel',
        picture: 'https://yt3.example/new.jpg',
        profile: '@renamed',
      })
    );
    expect(result.refreshed).toBe(1);
  });

  it('flags, and does not delete, a channel whose grant Google refuses (invalid_grant)', async () => {
    const repo = makeRepo();
    repo.findActive.mockResolvedValue([
      { id: 'int-1', organizationId: 'org-1', internalId: 'UC123', refreshToken: 'refresh-token', refreshNeeded: false },
    ]);
    const provider = makeProvider({
      refreshToken: jest.fn(async () => {
        throw googleError('invalid_grant');
      }),
    });

    const result = await build(repo, provider).runDailyPurge(NOW);

    expect(result.flagged).toBe(1);
    expect(repo.flagForReconnect).toHaveBeenCalledWith('int-1');
    expect(repo.purgeIntegration).not.toHaveBeenCalled();
    expect(provider.revokeToken).not.toHaveBeenCalled();
  });

  it('flags an invalid_rapt channel for reconnect instead of deleting it', async () => {
    const repo = makeRepo();
    repo.findActive.mockResolvedValue([
      { id: 'int-1', organizationId: 'org-1', internalId: 'UC123', refreshToken: 'refresh-token' },
    ]);
    const provider = makeProvider({
      refreshToken: jest.fn(async () => {
        throw googleError('invalid_grant', 'invalid_rapt');
      }),
    });

    const result = await build(repo, provider).runDailyPurge(NOW);

    expect(result.flagged).toBe(1);
    expect(repo.flagForReconnect).toHaveBeenCalledWith('int-1');
    expect(repo.purgeIntegration).not.toHaveBeenCalled();
  });

  it('keeps going when one channel fails transiently', async () => {
    const repo = makeRepo();
    repo.findActive.mockResolvedValue([
      { id: 'x', organizationId: 'org-1', internalId: 'UC1', refreshToken: 'r1' },
      { id: 'y', organizationId: 'org-1', internalId: 'UC2', refreshToken: 'r2' },
    ]);
    const provider = makeProvider({
      refreshToken: jest
        .fn()
        .mockRejectedValueOnce(new Error('ETIMEDOUT'))
        .mockResolvedValueOnce({ accessToken: 'a', expiresIn: 3600 }),
    });

    const result = await build(repo, provider).runDailyPurge(NOW);

    expect(result.failed).toBe(1);
    expect(result.refreshed).toBe(1);
  });
});

describe('YouTubeDataDeletionService.processDeletionRequest', () => {
  const withTargets = () => {
    const repo: any = makeRepo([youtubeRow({ id: 'a' }), youtubeRow({ id: 'b' })]);
    repo.findRequestTargets = jest.fn(async () => [
      { id: 'a', organizationId: 'org-1', name: 'My Channel', deletedAt: null },
      { id: 'b', organizationId: 'org-1', name: 'My Channel', deletedAt: null },
    ]);
    repo.retire = jest.fn(async () => ({ count: 1 }));
    return repo;
  };

  it('is a dry run without confirm', async () => {
    const repo = withTargets();

    const result = await build(repo).processDeletionRequest({ email: 'a@b.c' }, false);

    expect(result.confirmed).toBe(false);
    expect(result.targets).toHaveLength(2);
    expect(repo.retire).not.toHaveBeenCalled();
    expect(repo.purgeIntegration).not.toHaveBeenCalled();
  });

  it('retires then deletes every target when confirmed', async () => {
    const repo = withTargets();

    const result = await build(repo).processDeletionRequest({ email: 'a@b.c' }, true);

    expect(result).toMatchObject({ confirmed: true, deleted: 2, failed: [] });
    expect(repo.retire).toHaveBeenCalledTimes(2);
    expect(repo.purgeIntegration).toHaveBeenCalledTimes(2);
  });

  it('reports failures; the row is already retired for the daily purge', async () => {
    const repo = withTargets();
    repo.purgeIntegration.mockImplementationOnce(async () => {
      throw new Error('db down');
    });

    const result = await build(repo).processDeletionRequest({ organizationId: 'org-1' }, true);

    expect(result.failed).toEqual(['a']);
    expect(repo.retire).toHaveBeenCalledWith('a');
  });

  it('refuses an empty filter', async () => {
    await expect(build(withTargets()).processDeletionRequest({}, true)).rejects.toThrow();
  });
});

describe('YouTubeDataDeletionService.runDailyPurge — 24-day metadata', () => {
  it('deletes channels whose metadata has not been refreshed in 24 days (backup copies then still go within 30)', async () => {
    const repo = makeRepo();
    repo.findStaleMetadata.mockResolvedValue(['int-1']);

    const result = await build(repo).runDailyPurge(NOW);

    expect(repo.findStaleMetadata).toHaveBeenCalledWith(new Date('2026-11-17T00:00:00Z'));
    expect(repo.purgeIntegration).toHaveBeenCalledWith('int-1', ['post-1', 'post-2'], VIDEO_NOTICES);
    expect(result.purged).toBe(1);
  });

  it('checks staleness after the refresh pass, so a refreshed channel is kept', async () => {
    const repo = makeRepo();
    const order: string[] = [];
    repo.findActive.mockImplementation(async () => {
      order.push('probe');
      return [];
    });
    repo.findStaleMetadata.mockImplementation(async () => {
      order.push('stale');
      return [];
    });

    await build(repo).runDailyPurge(NOW);

    expect(order).toEqual(['probe', 'stale']);
  });
});

describe('YouTubeDataDeletionService — legacy hashed rows', () => {
  it('does not send an MD5-hashed token to Google, but still deletes the row', async () => {
    const md5 = 'd41d8cd98f00b204e9800998ecf8427e';
    const repo = makeRepo([youtubeRow({ token: md5, refreshToken: md5 })]);
    const provider = makeProvider();

    const result = await build(repo, provider).deleteYouTubeData('int-1', 'safety_net');

    expect(provider.revokeToken).not.toHaveBeenCalled();
    expect(result).toEqual({ deleted: true, revoked: false });
  });
});

describe('YouTubeDataDeletionService — reconnect notice', () => {
  const raptChannel = () => {
    const repo = makeRepo();
    repo.findActive.mockResolvedValue([
      { id: 'int-1', organizationId: 'org-1', internalId: 'UC123', refreshToken: 'refresh-token' },
    ]);
    const provider = makeProvider({
      refreshToken: jest.fn(async () => {
        throw googleError('invalid_grant', 'invalid_rapt');
      }),
    });
    return { repo, provider };
  };

  const buildWithNotifications = (repo: any, provider: any, notifications: any) =>
    new YouTubeDataDeletionService(
      repo,
      { getSocialIntegration: jest.fn(() => provider) } as any,
      makeCache() as any,
      makeWorkflows() as any,
      notifications,
      makeQueue() as any
    );

  it('tells the Workspace, by in-app notice and email, about the 7-day deadline', async () => {
    const { repo, provider } = raptChannel();
    const notifications = { inAppNotification: jest.fn(async () => undefined) };

    await buildWithNotifications(repo, provider, notifications).runDailyPurge(NOW);

    expect(notifications.inAppNotification).toHaveBeenCalledTimes(1);
    const [org, subject, message, sendEmail, digest, type] =
      notifications.inAppNotification.mock.calls[0] as any[];
    expect(org).toBe('org-1');
    expect(subject).toMatch(/reconnected/);
    expect(message).toMatch(/within 7 days/);
    expect(message).toMatch(/delete its stored YouTube data/);
    // Email to the Workspace members, sent whatever their email preferences.
    expect([sendEmail, digest, type]).toEqual([true, false, 'info']);
  });

  it('does not notify again for a channel that was already flagged', async () => {
    const { repo, provider } = raptChannel();
    repo.flagForReconnect.mockResolvedValue(false);
    const notifications = { inAppNotification: jest.fn(async () => undefined) };

    await buildWithNotifications(repo, provider, notifications).runDailyPurge(NOW);

    expect(notifications.inAppNotification).not.toHaveBeenCalled();
  });

  it('keeps the flag when the notice cannot be sent', async () => {
    const { repo, provider } = raptChannel();
    const notifications = {
      inAppNotification: jest.fn(async () => {
        throw new Error('smtp down');
      }),
    };

    const result = await buildWithNotifications(repo, provider, notifications).runDailyPurge(NOW);

    expect(repo.flagForReconnect).toHaveBeenCalledWith('int-1');
    expect(result.flagged).toBe(1);
    expect(result.failed).toBe(0);
  });
});

describe('YouTubeDataDeletionService — revoke retries from Redis, data erased at once', () => {
  const quiet = (service: any) => {
    const warn = jest.spyOn(service['_logger'], 'warn').mockImplementation(() => undefined);
    jest.spyOn(service['_logger'], 'error').mockImplementation(() => undefined);
    return () => warn.mock.calls.map((c: any[]) => JSON.parse(c[0]).event);
  };
  const DAY_S = 24 * 60 * 60;

  it.each([
    ['Google unreachable (5xx)', 503, undefined],
    ['another 400', 400, 'invalid_request'],
    ['a network error', undefined, undefined],
  ])('on %s: queues the token for 5 days and deletes everything now', async (_l, status, code) => {
    const repo = makeRepo([youtubeRow({ rootInternalId: 'google-1' })]);
    const queue = makeQueue();
    const service = build(repo, makeProvider({ revokeToken: failingRevoke(status as any, code) }), makeCache(), queue);
    const events = quiet(service);

    const result = await service.deleteYouTubeData('int-1', 'disconnect');

    expect(result).toEqual({ deleted: true, revoked: false, revokePending: true });
    expect(queue.add).toHaveBeenCalledWith(
      'int-1',
      { token: 'refresh-token', rootInternalId: 'google-1' },
      5 * DAY_S
    );
    expect(repo.purgeIntegration).toHaveBeenCalled();
    expect(repo.store.get('int-1').refreshToken).toBeNull();
    expect(events()).toContain('youtube_revoke_queued');
  });

  it('queues before the scrub, so a Redis failure leaves the row and its token for a retry', async () => {
    const repo = makeRepo();
    const queue = makeQueue();
    queue.add.mockRejectedValue(new Error('redis down'));
    const service = build(repo, makeProvider({ revokeToken: failingRevoke(503) }), makeCache(), queue);
    quiet(service);

    await expect(service.deleteYouTubeData('int-1', 'disconnect')).rejects.toThrow('redis down');

    expect(repo.purgeIntegration).not.toHaveBeenCalled();
    expect(repo.store.get('int-1').refreshToken).toBe('refresh-token');
  });

  it('queues nothing when Google accepts the revoke', async () => {
    const repo = makeRepo();
    const queue = makeQueue();

    await build(repo, makeProvider(), makeCache(), queue).deleteYouTubeData('int-1', 'disconnect');

    expect(queue.add).not.toHaveBeenCalled();
  });

  it('the daily purge retries a queued revoke and drops it once Google accepts', async () => {
    const repo = makeRepo([]);
    const queue = makeQueue([{ integrationId: 'gone-1', token: 'rt', rootInternalId: 'g', ttlSeconds: 3 * DAY_S }]);
    const provider = makeProvider();

    const result = await build(repo, provider, makeCache(), queue).runDailyPurge(NOW);

    expect(provider.revokeToken).toHaveBeenCalledWith('rt');
    expect(result.revokesRetried).toBe(1);
    expect(queue.store.size).toBe(0);
  });

  it('keeps a queued revoke that fails again while time is left', async () => {
    const repo = makeRepo([]);
    const queue = makeQueue([{ integrationId: 'gone-1', token: 'rt', rootInternalId: 'g', ttlSeconds: 3 * DAY_S }]);
    const service = build(repo, makeProvider({ revokeToken: failingRevoke(503) }), makeCache(), queue);
    quiet(service);

    const result = await service.runDailyPurge(NOW);

    expect(result.revokePending).toBe(1);
    expect(queue.store.size).toBe(1);
  });

  it('gives up on the last try, logs youtube_revoke_gave_up, and drops the token', async () => {
    const repo = makeRepo([]);
    const queue = makeQueue([{ integrationId: 'gone-1', token: 'rt', rootInternalId: 'g', ttlSeconds: 20 * 60 * 60 }]);
    const service = build(repo, makeProvider({ revokeToken: failingRevoke(503) }), makeCache(), queue);
    const events = quiet(service);

    const result = await service.runDailyPurge(NOW);

    expect(result.revokesAbandoned).toBe(1);
    expect(queue.store.size).toBe(0);
    expect(events()).toContain('youtube_revoke_gave_up');
  });

  it('drops a queued revoke without calling Google when a live channel now holds the grant', async () => {
    const repo = makeRepo([]);
    repo.sharesGrantWithLiveChannel.mockResolvedValue(true);
    const queue = makeQueue([{ integrationId: 'gone-1', token: 'rt', rootInternalId: 'g', ttlSeconds: 3 * DAY_S }]);
    const provider = makeProvider();

    await build(repo, provider, makeCache(), queue).runDailyPurge(NOW);

    expect(repo.sharesGrantWithLiveChannel).toHaveBeenCalledWith({
      id: 'gone-1',
      rootInternalId: 'g',
      token: '',
      refreshToken: 'rt',
    });
    expect(provider.revokeToken).not.toHaveBeenCalled();
    expect(queue.store.size).toBe(0);
  });

  it('a deletion request reports a target whose revoke is queued', async () => {
    const repo = makeRepo();
    repo.findRequestTargets = jest.fn(async () => [{ id: 'int-1', organizationId: 'org-1', name: 'x', deletedAt: null }]);
    const service = build(repo, makeProvider({ revokeToken: failingRevoke(503) }));
    quiet(service);

    const result = await service.processDeletionRequest({ email: 'a@b.c' }, true);

    expect(result.deleted).toBe(1);
    expect(result.pending).toEqual(['int-1']);
  });
});

describe('YouTubeDataDeletionService — publish notifications', () => {
  it('reads the video refs before the scrub and hands them to the same transaction', async () => {
    const repo = makeRepo();
    const order: string[] = [];
    repo.getVideoRefs.mockImplementation(async () => {
      order.push('readVideoRefs');
      return ['vid-1'];
    });
    repo.purgeIntegration.mockImplementation(async () => {
      order.push('purge');
    });

    await build(repo).deleteYouTubeData('int-1', 'disconnect');

    expect(order).toEqual(['readVideoRefs', 'purge']);
    expect(repo.purgeIntegration).toHaveBeenCalledWith('int-1', ['post-1', 'post-2'], {
      organizationId: 'org-1',
      videoRefs: ['vid-1'],
      channelName: 'My Channel',
    });
  });

  it('still deletes the notices when the revoke is queued', async () => {
    const repo = makeRepo();
    const service = build(repo, makeProvider({ revokeToken: failingRevoke(503) }));
    jest.spyOn(service['_logger'], 'warn').mockImplementation(() => undefined);
    jest.spyOn(service['_logger'], 'error').mockImplementation(() => undefined);

    await service.deleteYouTubeData('int-1', 'disconnect');

    expect(repo.purgeIntegration).toHaveBeenCalledWith('int-1', ['post-1', 'post-2'], VIDEO_NOTICES);
  });
});

describe('YouTubeDataDeletionService — shared Google grant', () => {
  it('does not revoke when another live channel holds the same grant, but still deletes this one', async () => {
    const repo = makeRepo([youtubeRow({ rootInternalId: 'google-1' })]);
    repo.sharesGrantWithLiveChannel.mockResolvedValue(true);
    const provider = makeProvider();

    const result = await build(repo, provider).deleteYouTubeData('int-1', 'disconnect');

    expect(repo.sharesGrantWithLiveChannel).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'int-1', rootInternalId: 'google-1' })
    );
    expect(provider.revokeToken).not.toHaveBeenCalled();
    expect(result).toEqual({ deleted: true, revoked: false, revokeSkipped: true });
    expect(repo.purgeIntegration).toHaveBeenCalled();
  });

  it('revokes when no other live channel holds the grant', async () => {
    const repo = makeRepo();
    const provider = makeProvider();

    const result = await build(repo, provider).deleteYouTubeData('int-1', 'disconnect');

    expect(provider.revokeToken).toHaveBeenCalledWith('refresh-token');
    expect(result).toEqual({ deleted: true, revoked: true });
  });

  it('does not ask about the grant when there is no token to revoke with', async () => {
    const repo = makeRepo([youtubeRow({ token: '', refreshToken: null })]);

    await build(repo).deleteYouTubeData('int-1', 'safety_net');

    expect(repo.sharesGrantWithLiveChannel).not.toHaveBeenCalled();
    expect(repo.purgeIntegration).toHaveBeenCalled();
  });
});

describe('YouTubeDataDeletionService — Phase A daily purge', () => {
  const notifier = () => ({ inAppNotification: jest.fn(async () => undefined) });
  const buildN = (repo: any, provider: any, notifications: any) =>
    new YouTubeDataDeletionService(
      repo,
      { getSocialIntegration: jest.fn(() => provider) } as any,
      makeCache() as any,
      makeWorkflows() as any,
      notifications,
      makeQueue() as any
    );
  const active = (over: Record<string, any> = {}) => ({
    id: 'int-1',
    organizationId: 'org-1',
    internalId: 'UC123',
    refreshToken: 'refresh-token',
    refreshNeeded: false,
    ...over,
  });
  const ORIGINAL_ENV = process.env.YOUTUBE_PURGE_ALLOW_MASS_DELETION;
  afterEach(() => {
    process.env.YOUTUBE_PURGE_ALLOW_MASS_DELETION = ORIGINAL_ENV;
  });

  it('notifies the Workspace when a channel is deleted because the reconnect window expired', async () => {
    const repo = makeRepo();
    repo.findExpiredReconnects.mockResolvedValue(['int-1']);
    const notifications = notifier();

    await buildN(repo, makeProvider(), notifications).runDailyPurge(NOW);

    expect(repo.purgeIntegration).toHaveBeenCalled();
    const [org, subject, message] = notifications.inAppNotification.mock.calls[0] as any[];
    expect(org).toBe('org-1');
    expect(subject).toMatch(/removed/);
    expect(message).toMatch(/not reconnected within 7 days/);
    expect(message).toMatch(/removed its scheduled posts/);
    expect(message).toMatch(/Videos already on YouTube are not affected/);
    expect(message).not.toContain('My Channel');
  });

  it('notifies the Workspace when a channel is deleted for stale metadata', async () => {
    const repo = makeRepo();
    repo.findStaleMetadata.mockResolvedValue(['int-1']);
    const notifications = notifier();

    await buildN(repo, makeProvider(), notifications).runDailyPurge(NOW);

    const [, , message] = notifications.inAppNotification.mock.calls[0] as any[];
    expect(message).toMatch(/for 24 days/);
  });

  it('sends no deletion notice for a deletion someone asked for', async () => {
    const repo = makeRepo([youtubeRow({ deletedAt: daysBefore(1) })]);
    repo.findPendingPurge.mockResolvedValue(['int-1']);
    const notifications = notifier();

    await buildN(repo, makeProvider(), notifications).runDailyPurge(NOW);

    expect(repo.purgeIntegration).toHaveBeenCalled();
    expect(notifications.inAppNotification).not.toHaveBeenCalled();
  });

  /** Expired reconnects in separate Workspaces; `overdue` are past 21 days. */
  const expiredIn = (repo: any, ids: string[], overdue: string[] = []) => {
    for (const id of ids) repo.store.set(id, youtubeRow({ id, organizationId: `org-${id}` }));
    repo.findExpiredReconnects.mockImplementation(async (before: Date) =>
      before.getTime() === new Date('2026-11-20T00:00:00Z').getTime() ? overdue : ids
    );
  };

  it('holds expired reconnects spanning more than 20% of Workspaces, and alerts', async () => {
    const repo = makeRepo();
    repo.countConnectedWorkspaces.mockResolvedValue(20);
    expiredIn(repo, ['a', 'b', 'c', 'd', 'e']);
    const service = build(repo);
    const error = jest.spyOn(service['_logger'], 'error').mockImplementation(() => undefined);

    const result = await service.runDailyPurge(NOW);

    expect(result.circuitOpen).toBe(true);
    expect(repo.purgeIntegration).not.toHaveBeenCalled();
    expect(String(error.mock.calls[0][0])).toContain('youtube_purge_circuit_open');
  });

  it('counts Workspaces, not channels: many channels of one Workspace do not open it', async () => {
    const ids = ['a', 'b', 'c', 'd', 'e'];
    const repo = makeRepo(ids.map((id) => youtubeRow({ id })));
    repo.countConnectedWorkspaces.mockResolvedValue(1);
    repo.findExpiredReconnects.mockResolvedValue(ids);

    const result = await build(repo).runDailyPurge(NOW);

    expect(result.circuitOpen).toBe(false);
    expect(result.purged).toBe(5);
  });

  it('can only delay: with the breaker open, channels flagged 21+ days ago are deleted anyway', async () => {
    const repo = makeRepo();
    repo.countConnectedWorkspaces.mockResolvedValue(1);
    expiredIn(repo, ['a', 'b', 'c', 'd'], ['a']);
    const service = build(repo);
    jest.spyOn(service['_logger'], 'error').mockImplementation(() => undefined);

    const result = await service.runDailyPurge(NOW);

    expect(result.circuitOpen).toBe(true);
    expect(repo.findExpiredReconnects).toHaveBeenCalledWith(new Date('2026-11-20T00:00:00Z'));
    expect(result.overdueReconnects).toBe(1);
    expect(repo.purgeIntegration).toHaveBeenCalledTimes(1);
    expect(repo.purgeIntegration.mock.calls[0][0]).toBe('a');
  });

  it('never holds stale-details deletions (24 + 6 backup days = 30), but alerts on a mass one', async () => {
    const repo = makeRepo();
    repo.countConnectedWorkspaces.mockResolvedValue(4);
    const ids = ['s1', 's2', 's3', 's4'];
    for (const id of ids) repo.store.set(id, youtubeRow({ id, organizationId: `org-${id}` }));
    repo.findStaleMetadata.mockResolvedValue(ids);
    const service = build(repo);
    const error = jest.spyOn(service['_logger'], 'error').mockImplementation(() => undefined);

    const result = await service.runDailyPurge(NOW);

    expect(result.circuitOpen).toBe(false);
    expect(result.purged).toBe(4);
    expect(String(error.mock.calls[0][0])).toContain('youtube_purge_mass_stale_deletion');
  });

  it('alerts an operator when day-17 warnings span too many Workspaces, 7 days ahead', async () => {
    const repo = makeRepo();
    repo.countConnectedWorkspaces.mockResolvedValue(4);
    repo.findMetadataWarnings.mockResolvedValue(
      ['w1', 'w2', 'w3', 'w4'].map((id) => ({ id, organizationId: `org-${id}` }))
    );
    const service = build(repo);
    const error = jest.spyOn(service['_logger'], 'error').mockImplementation(() => undefined);

    const result = await service.runDailyPurge(NOW);

    expect(result.metadataWarned).toBe(4);
    const logged = JSON.parse(String(error.mock.calls[0][0]));
    expect(logged).toMatchObject({ event: 'youtube_purge_mass_metadata_warning', workspaces: 4, deletionInDays: 7 });
  });

  it('allows expired reconnects in up to 3 Workspaces however few there are', async () => {
    const repo = makeRepo();
    repo.countConnectedWorkspaces.mockResolvedValue(3);
    expiredIn(repo, ['a', 'b', 'c']);

    const result = await build(repo).runDailyPurge(NOW);

    expect(result.circuitOpen).toBe(false);
    expect(result.purged).toBe(3);
  });

  it('lets an operator override the breaker with YOUTUBE_PURGE_ALLOW_MASS_DELETION', async () => {
    process.env.YOUTUBE_PURGE_ALLOW_MASS_DELETION = 'true';
    const ids = ['a', 'b', 'c', 'd', 'e'];
    const repo = makeRepo();
    repo.countConnectedWorkspaces.mockResolvedValue(5);
    expiredIn(repo, ids);

    const result = await build(repo).runDailyPurge(NOW);

    expect(result.circuitOpen).toBe(false);
    expect(result.purged).toBe(5);
  });

  it('counts a channel once when it is both expired and stale', async () => {
    const repo = makeRepo();
    repo.findExpiredReconnects.mockResolvedValue(['int-1']);
    repo.findStaleMetadata.mockResolvedValue(['int-1']);

    const result = await build(repo).runDailyPurge(NOW);

    expect(result.staleMetadata).toBe(0);
    expect(repo.findIntegration).toHaveBeenCalledTimes(1);
  });

  it('lifts the flag on a flagged channel whose grant and metadata work again', async () => {
    const repo = makeRepo();
    repo.findActive.mockResolvedValue([active({ refreshNeeded: true })]);

    const result = await build(repo).runDailyPurge(NOW);

    expect(repo.clearReconnectFlag).toHaveBeenCalledWith('int-1');
    expect(result.flagsCleared).toBe(1);
  });

  it('keeps the flag when the grant works but the metadata cannot be fetched', async () => {
    const repo = makeRepo();
    repo.findActive.mockResolvedValue([active({ refreshNeeded: true })]);
    const provider = makeProvider({
      fetchPageInformation: jest.fn(async () => {
        throw new Error('quotaExceeded');
      }),
    });

    const result = await build(repo, provider).runDailyPurge(NOW);

    expect(repo.clearReconnectFlag).not.toHaveBeenCalled();
    expect(result.metadataFetchFailed).toBe(1);
  });

  it('leaves a flagged channel alone, without failing, when its grant is still refused', async () => {
    const repo = makeRepo();
    repo.findActive.mockResolvedValue([active({ refreshNeeded: true })]);
    const provider = makeProvider({
      refreshToken: jest.fn(async () => {
        throw googleError('invalid_grant');
      }),
    });

    const result = await build(repo, provider).runDailyPurge(NOW);

    expect(result.failed).toBe(0);
    expect(repo.flagForReconnect).not.toHaveBeenCalled();
    expect(repo.purgeIntegration).not.toHaveBeenCalled();
  });

  it('counts metadata fetch failures and does not mark the metadata refreshed', async () => {
    const repo = makeRepo();
    repo.findActive.mockResolvedValue([active()]);
    const provider = makeProvider({
      fetchPageInformation: jest.fn(async () => {
        throw new Error('quotaExceeded');
      }),
    });

    const result = await build(repo, provider).runDailyPurge(NOW);

    expect(result.metadataFetchFailed).toBe(1);
    expect(repo.updateFromProbe).toHaveBeenCalledWith(
      'int-1',
      expect.objectContaining({ name: undefined })
    );
  });

  it('starts the reconnect window, with a notice, for channels flagged before it existed', async () => {
    const repo = makeRepo();
    repo.findFlaggedWithoutWindow.mockResolvedValue([{ id: 'int-1', organizationId: 'org-1' }]);
    const notifications = notifier();

    const result = await buildN(repo, makeProvider(), notifications).runDailyPurge(NOW);

    expect(repo.startReconnectWindow).toHaveBeenCalledWith('int-1');
    expect(result.windowsStarted).toBe(1);
    const [, subject, message] = notifications.inAppNotification.mock.calls[0] as any[];
    expect(subject).toMatch(/reconnected/);
    expect(message).toMatch(/within 7 days/);
  });

  it('moves a picked channel stuck in the picker state to the reconnect flow, with a notice, and never deletes it', async () => {
    const repo = makeRepo();
    repo.findStuckPickedChannels.mockResolvedValue([{ id: 'int-1', organizationId: 'org-1' }]);
    const notifications = notifier();

    const result = await buildN(repo, makeProvider(), notifications).runDailyPurge(NOW);

    expect(repo.moveStuckChannelToReconnect).toHaveBeenCalledWith('int-1');
    expect(result.stuckMovedToReconnect).toBe(1);
    expect(result.purged).toBe(0);
    const [, subject, message] = notifications.inAppNotification.mock.calls[0] as any[];
    expect(subject).toMatch(/reconnected/);
    expect(message).toMatch(/within 7 days/);
  });

  it('does not notify again for a stuck channel another pass already moved', async () => {
    const repo = makeRepo();
    repo.findStuckPickedChannels.mockResolvedValue([{ id: 'int-1', organizationId: 'org-1' }]);
    repo.moveStuckChannelToReconnect.mockResolvedValue(false);
    const notifications = notifier();

    const result = await buildN(repo, makeProvider(), notifications).runDailyPurge(NOW);

    expect(result.stuckMovedToReconnect).toBe(0);
    expect(notifications.inAppNotification).not.toHaveBeenCalled();
  });

  it('does not notify twice when the window was already started', async () => {
    const repo = makeRepo();
    repo.findFlaggedWithoutWindow.mockResolvedValue([{ id: 'int-1', organizationId: 'org-1' }]);
    repo.startReconnectWindow.mockResolvedValue(false);
    const notifications = notifier();

    await buildN(repo, makeProvider(), notifications).runDailyPurge(NOW);

    expect(notifications.inAppNotification).not.toHaveBeenCalled();
  });

  it('warns once at 17 days of stale metadata, 7 days before the deletion', async () => {
    const repo = makeRepo();
    repo.findMetadataWarnings.mockResolvedValue([{ id: 'int-1', organizationId: 'org-1' }]);
    const notifications = notifier();

    const result = await buildN(repo, makeProvider(), notifications).runDailyPurge(NOW);

    expect(repo.findMetadataWarnings).toHaveBeenCalledWith(daysBefore(17));
    expect(result.metadataWarned).toBe(1);
    const [, , message] = notifications.inAppNotification.mock.calls[0] as any[];
    expect(message).toMatch(/for 17 days/);
    expect(message).toMatch(/within 7 days/);

    repo.markMetadataWarned.mockResolvedValue(false);
    notifications.inAppNotification.mockClear();
    await buildN(repo, makeProvider(), notifications).runDailyPurge(NOW);
    expect(notifications.inAppNotification).not.toHaveBeenCalled();
  });
});

describe('YouTubeDataDeletionService — channel images', () => {
  const ENV = { FRONTEND_URL: process.env.FRONTEND_URL, CLOUDFLARE_BUCKET_URL: process.env.CLOUDFLARE_BUCKET_URL };
  beforeEach(() => {
    process.env.FRONTEND_URL = 'https://app.example';
    process.env.CLOUDFLARE_BUCKET_URL = 'https://cdn.example/bucket';
  });
  afterEach(() => {
    process.env.FRONTEND_URL = ENV.FRONTEND_URL;
    process.env.CLOUDFLARE_BUCKET_URL = ENV.CLOUDFLARE_BUCKET_URL;
  });
  const withStorage = (service: any) => {
    const storage = { removeFile: jest.fn(async () => undefined) };
    service._storage = storage;
    return storage;
  };

  it.each([
    'https://app.example/uploads/2026/12/10/abc.jpg',
    'https://cdn.example/bucket/abc.png',
  ])('removes our stored copy %s when the channel is deleted', async (picture) => {
    const repo = makeRepo([youtubeRow({ picture })]);
    const service = build(repo);
    const storage = withStorage(service);

    await service.deleteYouTubeData('int-1', 'disconnect');

    expect(storage.removeFile).toHaveBeenCalledWith(picture);
  });

  it('never hands a Google URL, or a look-alike, to storage', async () => {
    for (const picture of [
      'https://yt3.ggpht.com/abc=s88',
      'https://app.example.evil/uploads/x.jpg',
      'https://app.example/other/x.jpg',
      null,
    ]) {
      const repo = makeRepo([youtubeRow({ picture })]);
      const service = build(repo);
      const storage = withStorage(service);
      await service.deleteYouTubeData('int-1', 'disconnect');
      expect(storage.removeFile).not.toHaveBeenCalled();
    }
  });

  it('keeps a file another row still points at', async () => {
    const repo = makeRepo([youtubeRow({ picture: 'https://app.example/uploads/a.jpg' })]);
    repo.pictureUsedElsewhere.mockResolvedValue(true);
    const service = build(repo);
    const storage = withStorage(service);

    await service.deleteYouTubeData('int-1', 'disconnect');

    expect(storage.removeFile).not.toHaveBeenCalled();
  });

  it('a storage failure does not block the deletion', async () => {
    const repo = makeRepo([youtubeRow({ picture: 'https://app.example/uploads/a.jpg' })]);
    const service = build(repo);
    const storage = withStorage(service);
    storage.removeFile.mockRejectedValue(new Error('EACCES'));
    jest.spyOn((service as any)._logger, 'warn').mockImplementation(() => undefined);

    await expect(service.deleteYouTubeData('int-1', 'disconnect')).resolves.toMatchObject({ deleted: true });
  });

  it('drops an old stored copy once the daily check stores Google\'s URL instead', async () => {
    const repo = makeRepo();
    repo.findActive.mockResolvedValue([
      {
        id: 'int-1',
        organizationId: 'org-1',
        internalId: 'UC123',
        refreshToken: 'refresh-token',
        refreshNeeded: false,
        picture: 'https://app.example/uploads/old.jpg',
      },
    ]);
    const service = build(repo);
    const storage = withStorage(service);

    await service.runDailyPurge(NOW);

    expect(repo.updateFromProbe).toHaveBeenCalledWith(
      'int-1',
      expect.objectContaining({ picture: 'https://yt3.example/new.jpg' })
    );
    expect(storage.removeFile).toHaveBeenCalledWith('https://app.example/uploads/old.jpg');
  });
});

describe('YouTubeDataDeletionService — video IDs, refreshed or cleared within 30 days', () => {
  const channel = () => ({
    id: 'int-1',
    organizationId: 'org-1',
    internalId: 'UC123',
    refreshToken: 'refresh-token',
    refreshNeeded: false,
  });
  const quiet = (service: any) =>
    jest.spyOn(service._logger, 'warn').mockImplementation(() => undefined);

  it('marks existing videos refreshed and clears deleted ones', async () => {
    const repo = makeRepo();
    repo.findActive.mockResolvedValue([channel()]);
    repo.getStoredVideoIds.mockResolvedValue(['v1', 'v2', 'v3']);
    const provider = makeProvider({ existingVideoIds: jest.fn(async () => ['v1', 'v3']) });

    const result = await build(repo, provider).runDailyPurge(NOW);

    expect(provider.existingVideoIds).toHaveBeenCalledWith('new-access', ['v1', 'v2', 'v3']);
    expect(repo.markVideosRefreshed).toHaveBeenCalledWith('int-1', ['v1', 'v3']);
    expect(repo.clearVideos).toHaveBeenCalledWith('int-1', 'org-1', ['v2']);
    expect(result.videosRefreshed).toBe(2);
    expect(result.videosCleared).toBe(1);
  });

  it('clears nothing when the YouTube call fails', async () => {
    const repo = makeRepo();
    repo.findActive.mockResolvedValue([channel()]);
    repo.getStoredVideoIds.mockResolvedValue(['v1']);
    const provider = makeProvider({
      existingVideoIds: jest.fn(async () => {
        throw new Error('quotaExceeded');
      }),
    });
    const service = build(repo, provider);
    quiet(service);

    const result = await service.runDailyPurge(NOW);

    expect(repo.clearVideos).not.toHaveBeenCalled();
    expect(repo.markVideosRefreshed).not.toHaveBeenCalled();
    expect(result.videoRefreshFailed).toBe(1);
    expect(result.failed).toBe(0);
  });

  it('treats "none of 4 or more videos exist" as a fault, not as all deleted', async () => {
    const repo = makeRepo();
    repo.findActive.mockResolvedValue([channel()]);
    repo.getStoredVideoIds.mockResolvedValue(['v1', 'v2', 'v3', 'v4']);
    const provider = makeProvider({ existingVideoIds: jest.fn(async () => []) });
    const service = build(repo, provider);
    quiet(service);

    const result = await service.runDailyPurge(NOW);

    expect(repo.clearVideos).not.toHaveBeenCalled();
    expect(result.videoRefreshFailed).toBe(1);
  });

  it('still clears a few videos that are all gone', async () => {
    const repo = makeRepo();
    repo.findActive.mockResolvedValue([channel()]);
    repo.getStoredVideoIds.mockResolvedValue(['v1', 'v2']);
    const provider = makeProvider({ existingVideoIds: jest.fn(async () => []) });

    await build(repo, provider).runDailyPurge(NOW);

    expect(repo.clearVideos).toHaveBeenCalledWith('int-1', 'org-1', ['v1', 'v2']);
  });

  it('does not check videos when the grant itself is refused', async () => {
    const repo = makeRepo();
    repo.findActive.mockResolvedValue([channel()]);
    const provider = makeProvider({
      refreshToken: jest.fn(async () => {
        throw googleError('invalid_grant');
      }),
      existingVideoIds: jest.fn(async () => []),
    });

    await build(repo, provider).runDailyPurge(NOW);

    expect(provider.existingVideoIds).not.toHaveBeenCalled();
  });

  it('clears video IDs not refreshed for 24 days', async () => {
    const repo = makeRepo();
    repo.clearUnrefreshedVideos.mockResolvedValue({ count: 4 });

    const result = await build(repo).runDailyPurge(NOW);

    expect(repo.clearUnrefreshedVideos).toHaveBeenCalledWith(daysBefore(24));
    expect(result.videosExpired).toBe(4);
  });
});

describe('YouTubeDataDeletionService — one age limit for every kind of YouTube data', () => {
  it('uses 24 days (30 less the ~6 days a backup keeps a copy) for every cutoff', async () => {
    const repo = makeRepo();

    await build(repo).runDailyPurge(NOW);

    const cutoff = daysBefore(24);
    expect(repo.findStaleMetadata).toHaveBeenCalledWith(cutoff);
    expect(repo.clearUnrefreshedVideos).toHaveBeenCalledWith(cutoff);
    expect(repo.deleteErrorsBefore).toHaveBeenCalledWith(cutoff);
    expect(repo.deleteYouTubeNotifications).toHaveBeenCalledWith(cutoff);
  });
});

describe('YOUTUBE_GOOGLE_CALLS=false (staging, local)', () => {
  const ORIGINAL = process.env.YOUTUBE_GOOGLE_CALLS;
  beforeEach(() => {
    process.env.YOUTUBE_GOOGLE_CALLS = 'false';
  });
  afterEach(() => {
    if (ORIGINAL === undefined) delete process.env.YOUTUBE_GOOGLE_CALLS;
    else process.env.YOUTUBE_GOOGLE_CALLS = ORIGINAL;
  });

  const quiet = (service: any) => {
    jest.spyOn(service._logger, 'warn').mockImplementation(() => undefined);
    jest.spyOn(service._logger, 'log').mockImplementation(() => undefined);
    return service;
  };

  it('deletes a channel without revoking at Google and without queueing a revoke', async () => {
    const repo = makeRepo();
    const provider = makeProvider();
    const queue = makeQueue();
    const service = quiet(build(repo, provider, makeCache(), queue));

    const result = await service.deleteYouTubeData('int-1', 'disconnect');

    expect(result).toEqual({ deleted: true, revoked: false });
    expect(provider.revokeToken).not.toHaveBeenCalled();
    expect(queue.add).not.toHaveBeenCalled();
    expect(repo.purgeIntegration).toHaveBeenCalled();
  });

  it('makes no Google call in the daily pass and runs no automatic deletion or warning', async () => {
    const repo = makeRepo();
    const provider = makeProvider();
    const queue = makeQueue([{ integrationId: 'old', token: 'tok', rootInternalId: null }]);
    repo.findExpiredReconnects.mockResolvedValue(['int-1']);
    repo.findStaleMetadata.mockResolvedValue(['int-1']);
    repo.findActive.mockResolvedValue([{ id: 'int-1', organizationId: 'org-1' }]);
    repo.findPendingPurge.mockResolvedValue([]);
    const service = quiet(build(repo, provider, makeCache(), queue));

    const result = await service.runDailyPurge(NOW);

    expect(provider.revokeToken).not.toHaveBeenCalled();
    expect(provider.refreshToken).not.toHaveBeenCalled();
    expect(repo.findActive).not.toHaveBeenCalled();
    expect(repo.findMetadataWarnings).not.toHaveBeenCalled();
    expect(repo.purgeIntegration).not.toHaveBeenCalled();
    expect(queue.list).not.toHaveBeenCalled();
    expect(result.purged).toBe(0);
    // Database clean-ups still run.
    expect(repo.deleteYouTubeNotifications).toHaveBeenCalled();
  });

  it('still finishes deletions someone asked for, and notifies in the app only', async () => {
    const repo = makeRepo([youtubeRow({ deletedAt: new Date('2026-12-01') })]);
    repo.findPendingPurge.mockResolvedValue(['int-1']);
    repo.findStuckPickedChannels.mockResolvedValue([{ id: 'int-2', organizationId: 'org-1' }]);
    const notifications = { inAppNotification: jest.fn(async () => undefined) };
    const service = quiet(
      new YouTubeDataDeletionService(
        repo as any,
        { getSocialIntegration: jest.fn(() => makeProvider()) } as any,
        makeCache() as any,
        makeWorkflows() as any,
        notifications as any,
        makeQueue() as any
      )
    );

    const result = await service.runDailyPurge(NOW);

    expect(result.purged).toBe(1);
    const call = notifications.inAppNotification.mock.calls[0] as any[];
    expect(call[3]).toBe(false);
  });
});
