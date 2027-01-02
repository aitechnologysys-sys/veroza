const HOUR = 3600;

// Seconds until we treat a TikTok access token as expired: TikTok's own
// expires_in, less an hour so a token is never used in its last moments.
// The margin is capped at half the lifetime, because an expiry of 0 is not saved.
export const tiktokTokenExpiry = (expiresIn?: number) =>
  expiresIn ? expiresIn - Math.min(HOUR, Math.floor(expiresIn / 2)) : 23 * HOUR;
