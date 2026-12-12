/**
 * The shape a YouTube integration row is left in once its data is deleted.
 *
 * The row itself stays, because posts and other records point at it and the
 * schema has no cascades. Every value that came from YouTube or Google is gone;
 * what remains is the internal cuid, the organization, and placeholders.
 */
import { makeId } from '@gitroom/nestjs-libraries/services/make.is';

export const YOUTUBE_PROVIDER = 'youtube';

/**
 * Providers that sign in through the same Google OAuth client
 * (YOUTUBE_CLIENT_ID). Google keeps one grant per Google account and client,
 * and revoking any token ends that whole grant, so a YouTube revoke also cuts
 * off every YouTube and Google Business Profile channel connected with the
 * same Google account. For both, `rootInternalId` is that Google account id.
 */
export const GOOGLE_GRANT_PROVIDERS = [YOUTUBE_PROVIDER, 'gmb'];

export const YOUTUBE_TOMBSTONE_NAME = 'Deleted channel';

export const YOUTUBE_TOMBSTONE_PREFIX = 'deleted_';

/**
 * The integration columns a channel deletion clears, shared by the YouTube
 * purge and the Meta scrub: credentials first, then every identifier and
 * profile value the platform supplied, with placeholders that keep the row
 * unique. Each caller adds its own provider-specific columns and deletedAt.
 */
export const tombstoneIdentity = () => ({
  token: '',
  refreshToken: null,
  tokenExpiration: null,
  refreshNeeded: false,
  refreshNeededAt: null,
  inBetweenSteps: false,
  disabled: true,
  name: YOUTUBE_TOMBSTONE_NAME,
  internalId: `${YOUTUBE_TOMBSTONE_PREFIX}${makeId(10)}`,
  rootInternalId: null,
  picture: null,
  profile: null,
});

/**
 * Appended to every "reconnect your channel" notice for YouTube. The daily
 * purge deletes a channel that has needed reconnecting for 7 days
 * (YOUTUBE_RECONNECT_WINDOW_DAYS), so the Workspace is told up front.
 */
export const YOUTUBE_RECONNECT_WARNING =
  'Reconnect this YouTube channel within 7 days, or Postaryx will delete its stored YouTube data (channel details, video IDs, upload status and tokens) and remove its scheduled posts, as required by YouTube API Services policy. Videos already on YouTube are not affected';

export const isYouTubeTombstone = (integration: {
  name: string;
  internalId: string;
}) =>
  integration.name === YOUTUBE_TOMBSTONE_NAME &&
  integration.internalId.startsWith(YOUTUBE_TOMBSTONE_PREFIX);

/**
 * False only when YOUTUBE_GOOGLE_CALLS is "false": an environment that is
 * not production (staging, local) and may hold a copy of production data.
 * Google's revoke endpoint needs only the token, not the client, so such an
 * environment would end real users' grants; its notice emails would reach
 * real users. With it off, the YouTube data job makes no Google call (no
 * revoke, no grant check) and sends notices in the app only. Default on.
 */
export const youTubeGoogleCallsEnabled = () =>
  (process.env.YOUTUBE_GOOGLE_CALLS || '').trim().toLowerCase() !== 'false';

/**
 * A YouTube row whose channel was never picked: the sign-in step stores the
 * Google account ID as both internalId and rootInternalId, and picking a
 * channel replaces internalId with the channel ID. Anything else (including
 * a legacy row with no rootInternalId) counts as a picked channel, the safe
 * side: a picked channel is never purged as an abandoned picker.
 */
export const isNeverPickedYouTubeRow = (integration: {
  internalId: string;
  rootInternalId?: string | null;
}) =>
  !!integration.rootInternalId &&
  integration.internalId === integration.rootInternalId;

/**
 * True when a URL points at a file in Postaryx's own storage (local uploads
 * or the Cloudflare bucket), not at Google's servers. Only such a URL may be
 * handed to the storage provider's removeFile: the bucket provider deletes
 * whatever key a URL ends with.
 */
export const isOwnUpload = (url?: string | null) => {
  if (!url) {
    return false;
  }
  const base = (value?: string) => (value || '').replace(/\/+$/, '');
  const prefixes = [
    process.env.FRONTEND_URL ? `${base(process.env.FRONTEND_URL)}/uploads/` : '',
    process.env.CLOUDFLARE_BUCKET_URL
      ? `${base(process.env.CLOUDFLARE_BUCKET_URL)}/`
      : '',
  ].filter(Boolean);
  return prefixes.some((prefix) => url.startsWith(prefix));
};
