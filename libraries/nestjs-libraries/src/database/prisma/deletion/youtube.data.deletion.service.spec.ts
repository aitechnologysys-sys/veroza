import {
  YouTubeDataDeletionService,
  isRevokedGrant,
} from '@gitroom/nestjs-libraries/database/prisma/deletion/youtube.data.deletion.service';

const NOW = new Date('2026-12-11T00:00:00Z');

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
  };
};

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

const build = (repo: any, provider: any = makeProvider(), cache: any = makeCache()) =>
  new YouTubeDataDeletionService(
    repo,
    { getSocialIntegration: jest.fn(() => provider) } as any,
    cache
  );

describe('isRevokedGrant', () => {
  it('treats invalid_grant as a revoked grant', () => {
    expect(isRevokedGrant(googleError('invalid_grant'))).toBe(true);
  });

  it('does not treat invalid_rapt (Workspace re-auth) as revoked', () => {
    expect(isRevokedGrant(googleError('invalid_grant', 'invalid_rapt'))).toBe(false);
  });

  it('ignores network and other errors', () => {
    expect(isRevokedGrant(new Error('ECONNRESET'))).toBe(false);
    expect(isRevokedGrant(undefined)).toBe(false);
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
    expect(repo.purgeIntegration).toHaveBeenCalledWith('int-1', ['post-1', 'post-2']);
    expect(repo.deleteChatMessagesMentioning).toHaveBeenCalledWith('org-1', 'int-1');
    expect(cache.clearIntegrationAnalytics).toHaveBeenCalledWith('org-1', 'int-1', [
      'post-1',
      'post-2',
    ]);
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

  it('still deletes locally when Google refuses the revoke', async () => {
    const repo = makeRepo();
    const provider = makeProvider({
      revokeToken: jest.fn(async () => {
        throw Object.assign(new Error('boom'), { status: 503 });
      }),
    });

    const result = await build(repo, provider).deleteYouTubeData('int-1', 'disconnect');

    expect(result).toEqual({ deleted: true, revoked: false });
    expect(repo.purgeIntegration).toHaveBeenCalled();
  });

  it('counts a 400 from Google (token already revoked) as revoked', async () => {
    const repo = makeRepo();
    const provider = makeProvider({
      revokeToken: jest.fn(async () => {
        throw Object.assign(new Error('bad'), { status: 400 });
      }),
    });

    const result = await build(repo, provider).deleteYouTubeData('int-1', 'disconnect');

    expect(result.revoked).toBe(true);
  });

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

  it('throws when the analytics cache sweep is cut short, so it is retried', async () => {
    const repo = makeRepo();

    await expect(
      build(repo, makeProvider(), makeCache(true)).deleteYouTubeData('int-1', 'disconnect')
    ).rejects.toThrow(/cache cleanup was incomplete/);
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

describe('YouTubeDataDeletionService.handleRefreshFailure', () => {
  it('deletes the data when Google reports invalid_grant', async () => {
    const repo = makeRepo();

    const handled = await build(repo).handleRefreshFailure(
      'int-1',
      googleError('invalid_grant')
    );

    expect(handled).toBe(true);
    expect(repo.purgeIntegration).toHaveBeenCalled();
  });

  it('leaves invalid_rapt and transient errors to the reconnect flow', async () => {
    const repo = makeRepo();
    const service = build(repo);

    expect(
      await service.handleRefreshFailure('int-1', googleError('invalid_grant', 'invalid_rapt'))
    ).toBe(false);
    expect(await service.handleRefreshFailure('int-1', new Error('timeout'))).toBe(false);
    expect(repo.purgeIntegration).not.toHaveBeenCalled();
  });
});

describe('YouTubeDataDeletionService.runDailyPurge', () => {
  it('purges pending rows and asks for those older than 7 days', async () => {
    const repo = makeRepo([youtubeRow({ deletedAt: new Date('2026-12-01') })]);
    repo.findPendingPurge.mockResolvedValue(['int-1']);

    const result = await build(repo).runDailyPurge(NOW);

    expect(repo.findPendingPurge).toHaveBeenCalledWith(new Date('2026-12-04T00:00:00Z'));
    expect(result.purged).toBe(1);
  });

  it('deletes stored API responses older than 30 days', async () => {
    const repo = makeRepo();

    const result = await build(repo).runDailyPurge(NOW);

    expect(repo.deleteErrorsBefore).toHaveBeenCalledWith(new Date('2026-11-11T00:00:00Z'));
    expect(result.errorsDeleted).toBe(3);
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

  it('deletes a channel whose grant was revoked from the Google side', async () => {
    const repo = makeRepo();
    repo.findActive.mockResolvedValue([
      { id: 'int-1', organizationId: 'org-1', internalId: 'UC123', refreshToken: 'refresh-token' },
    ]);
    const provider = makeProvider({
      refreshToken: jest.fn(async () => {
        throw googleError('invalid_grant');
      }),
    });

    const result = await build(repo, provider).runDailyPurge(NOW);

    expect(result.revokedAtGoogle).toBe(1);
    expect(repo.purgeIntegration).toHaveBeenCalledWith('int-1', ['post-1', 'post-2']);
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

describe('YouTubeDataDeletionService.runDailyPurge — 30-day metadata', () => {
  it('deletes channels whose metadata has not been refreshed in 30 days', async () => {
    const repo = makeRepo();
    repo.findStaleMetadata.mockResolvedValue(['int-1']);

    const result = await build(repo).runDailyPurge(NOW);

    expect(repo.findStaleMetadata).toHaveBeenCalledWith(new Date('2026-11-11T00:00:00Z'));
    expect(repo.purgeIntegration).toHaveBeenCalledWith('int-1', ['post-1', 'post-2']);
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
      notifications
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
