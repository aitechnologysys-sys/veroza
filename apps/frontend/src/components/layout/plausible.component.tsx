'use client';

import { FC, ReactNode } from 'react';
import PlausibleProvider from 'next-plausible';
import { useIsPreview } from '@gitroom/frontend/components/layout/skip.on.preview';

// The page itself is inside this provider, so SkipOnPreview would hide it too
export const PlausibleComponent: FC<{
  domain: string;
  children: ReactNode;
}> = ({ domain, children }) => (
  <PlausibleProvider
    domain={domain}
    enabled={useIsPreview() ? false : undefined}
  >
    {children}
  </PlausibleProvider>
);
