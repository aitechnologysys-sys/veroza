import { notFound } from 'next/navigation';
import { isOAuthAppsEnabled } from '@gitroom/helpers/utils/feature.flags';
import { OAuthAuthorize } from '@gitroom/frontend/components/oauth/authorize.component';
import { cookies } from 'next/headers';

export const dynamic = 'force-dynamic';

// signed-out visitors get the page too (sign in, or use self-hosted)
export default async function OAuthAuthorizePage() {
  // third-party apps, off unless POSTARYX_ENABLE_OAUTH_APPS is "true"
  // (docs/automation-feature-flags.md)
  if (!isOAuthAppsEnabled()) {
    notFound();
  }
  const get = (await cookies()).get('auth');
  return <OAuthAuthorize logged={!!get?.name} />;
}
