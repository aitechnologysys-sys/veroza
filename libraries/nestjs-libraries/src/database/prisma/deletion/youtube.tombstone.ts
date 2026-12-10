/**
 * The shape a YouTube integration row is left in once its data is deleted.
 *
 * The row itself stays, because posts and other records point at it and the
 * schema has no cascades. Every value that came from YouTube or Google is gone;
 * what remains is the internal cuid, the organization, and placeholders.
 */
export const YOUTUBE_PROVIDER = 'youtube';

export const YOUTUBE_TOMBSTONE_NAME = 'Deleted channel';

export const YOUTUBE_TOMBSTONE_PREFIX = 'deleted_';

/**
 * Appended to every "reconnect your channel" notice for YouTube. The daily
 * purge deletes a channel that has needed reconnecting for 7 days
 * (YOUTUBE_RECONNECT_WINDOW_DAYS), so the Workspace is told up front.
 */
export const YOUTUBE_RECONNECT_WARNING =
  'Reconnect this YouTube channel within 7 days, or Postaryx will delete its stored YouTube data (channel details, video IDs, upload status and tokens) as required by YouTube API Services policy';

export const isYouTubeTombstone = (integration: {
  name: string;
  internalId: string;
}) =>
  integration.name === YOUTUBE_TOMBSTONE_NAME &&
  integration.internalId.startsWith(YOUTUBE_TOMBSTONE_PREFIX);
