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

export const isYouTubeTombstone = (integration: {
  name: string;
  internalId: string;
}) =>
  integration.name === YOUTUBE_TOMBSTONE_NAME &&
  integration.internalId.startsWith(YOUTUBE_TOMBSTONE_PREFIX);
