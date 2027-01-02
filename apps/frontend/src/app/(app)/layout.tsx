import { SentryComponent } from '@gitroom/frontend/components/layout/sentry.component';

export const dynamic = 'force-dynamic';
import '../global.scss';
import 'react-tooltip/dist/react-tooltip.css';
import '@copilotkit/react-ui/styles.css';
import LayoutContext from '@gitroom/frontend/components/layout/layout.context';
import { ReactNode } from 'react';
import { Fraunces, Geist, Geist_Mono } from 'next/font/google';
import clsx from 'clsx';
import { VariableContextComponent } from '@gitroom/react/helpers/variable.context';
import { Fragment } from 'react';
import UtmSaver from '@gitroom/helpers/utils/utm.saver';
import { InviteSaver } from '@gitroom/frontend/components/billing/invite.code';
import { DubAnalytics } from '@gitroom/frontend/components/layout/dubAnalytics';
import { FacebookComponent } from '@gitroom/frontend/components/layout/facebook.component';
import { PlausibleComponent } from '@gitroom/frontend/components/layout/plausible.component';
import { SkipOnPreview } from '@gitroom/frontend/components/layout/skip.on.preview';
import { GoogleTagManagerComponent } from '@gitroom/frontend/components/layout/gtm.component';
import { cookies } from 'next/headers';
import {
  cookieName,
  fallbackLng,
} from '@gitroom/react/translation/i18n.config';
import { HtmlComponent } from '@gitroom/frontend/components/layout/html.component';
import Script from 'next/script';
import { ChangeDirClient } from '@gitroom/frontend/components/new-layout/change.dir.client';
import { isBillingEnabled } from '@gitroom/helpers/utils/is.billing.enabled';
import { enabledFeatures } from '@gitroom/helpers/utils/feature.flags';

const geist = Geist({
  subsets: ['latin'],
  variable: '--font-geist',
  display: 'swap',
});

const geistMono = Geist_Mono({
  subsets: ['latin'],
  variable: '--font-geist-mono',
  display: 'swap',
});

const fraunces = Fraunces({
  subsets: ['latin'],
  style: ['normal', 'italic'],
  variable: '--font-fraunces',
  display: 'swap',
});

const genericOauthEnabled =
  process.env.POSTARYX_GENERIC_OAUTH ?? process.env.POSTIZ_GENERIC_OAUTH;
const oauthLogoUrl =
  process.env.NEXT_PUBLIC_POSTARYX_OAUTH_LOGO_URL ||
  process.env.NEXT_PUBLIC_POSTIZ_OAUTH_LOGO_URL;
const oauthDisplayName =
  process.env.NEXT_PUBLIC_POSTARYX_OAUTH_DISPLAY_NAME ||
  process.env.NEXT_PUBLIC_POSTIZ_OAUTH_DISPLAY_NAME;
const analyticsDomainSource =
  process.env.POSTARYX_PUBLIC_URL || process.env.FRONTEND_URL || 'localhost';

const analyticsHostname = (() => {
  try {
    return new URL(analyticsDomainSource).hostname;
  } catch {
    return analyticsDomainSource;
  }
})();

export default async function AppLayout({ children }: { children: ReactNode }) {
  const cookieStore = await cookies();
  const language = cookieStore.get(cookieName)?.value || fallbackLng;
  const Plausible = isBillingEnabled() ? PlausibleComponent : Fragment;
  return (
    <html>
      <head>
        <link rel="icon" href="/favicon.ico" sizes="any" />
        {!!process.env.DATAFAST_WEBSITE_ID && (
          <SkipOnPreview>
            <Script
              data-website-id={process.env.DATAFAST_WEBSITE_ID}
              data-domain={analyticsHostname}
              src="https://datafa.st/js/script.js"
              strategy="afterInteractive"
            />
          </SkipOnPreview>
        )}
      </head>
      <ChangeDirClient />
      <body
        className={clsx(
          geist.variable,
          geistMono.variable,
          fraunces.variable,
          'dark font-sans text-primary !bg-primary'
        )}
      >
        <VariableContextComponent
          storageProvider={
            process.env.STORAGE_PROVIDER! as 'local' | 'cloudflare'
          }
          environment={process.env.NODE_ENV!}
          backendUrl={process.env.NEXT_PUBLIC_BACKEND_URL!}
          plontoKey={process.env.NEXT_PUBLIC_POLOTNO!}
          stripeClient={process.env.STRIPE_PUBLISHABLE_KEY!}
          isChatBase={!!process.env.CHATBASE_TOKEN}
          billingEnabled={isBillingEnabled()}
          features={enabledFeatures()}
          discordUrl={process.env.NEXT_PUBLIC_DISCORD_SUPPORT!}
          frontEndUrl={process.env.FRONTEND_URL!}
          isGeneral={!!process.env.IS_GENERAL}
          genericOauth={!!genericOauthEnabled}
          oauthLogoUrl={oauthLogoUrl!}
          oauthDisplayName={oauthDisplayName!}
          uploadDirectory={process.env.NEXT_PUBLIC_UPLOAD_STATIC_DIRECTORY!}
          cloudflareUrl={process.env.CLOUDFLARE_BUCKET_URL || ''}
          mainUrl={process.env.MAIN_URL || ''}
          mcpUrl={process.env.MCP_URL}
          // Off: the Dub setup (refer: postiz.pro) is upstream Postiz's, not ours.
          dub={false}
          facebookPixel={process.env.NEXT_PUBLIC_FACEBOOK_PIXEL!}
          telegramBotName={process.env.TELEGRAM_BOT_NAME!}
          neynarClientId={process.env.NEYNAR_CLIENT_ID!}
          appleClientId={process.env.APPLE_CLIENT_ID!}
          isSecured={!process.env.NOT_SECURED}
          disableImageCompression={!!process.env.DISABLE_IMAGE_COMPRESSION}
          disableXAnalytics={!!process.env.DISABLE_X_ANALYTICS}
          sentryDsn={process.env.NEXT_PUBLIC_SENTRY_DSN!}
          extensionId={process.env.EXTENSION_ID || ''}
          googleAdsId={process.env.NEXT_PUBLIC_GTM_ID}
          googleAdsTrialTracking={process.env.NEXT_PUBLIC_TRACKING_TRIAL}
          language={language}
          recaptchaSiteKey={process.env.RECAPTCHA_SITE_KEY || ''}
          mediaProcessing={
            process.env.STORAGE_PROVIDER === 'cloudflare' &&
            !!process.env.RUNPOD_API_KEY &&
            !!process.env.RUNPOD_ENDPOINT_ID
          }
          transloadit={
            process.env.TRANSLOADIT_AUTH && process.env.TRANSLOADIT_TEMPLATE
              ? [
                  process.env.TRANSLOADIT_AUTH!,
                  process.env.TRANSLOADIT_TEMPLATE!,
                ]
              : []
          }
        >
          <SentryComponent>
            <HtmlComponent />
            <SkipOnPreview>
              <DubAnalytics />
              <FacebookComponent />
              <GoogleTagManagerComponent
                gtmId={process.env.NEXT_PUBLIC_GTM_ID}
              />
            </SkipOnPreview>
            <Plausible
              domain={analyticsHostname}
            >
              <LayoutContext>
                <UtmSaver />
                <InviteSaver />
                {children}
              </LayoutContext>
            </Plausible>
          </SentryComponent>
        </VariableContextComponent>
      </body>
    </html>
  );
}
