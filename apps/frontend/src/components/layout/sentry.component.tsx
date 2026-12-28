'use client';

import { FC, ReactNode, useEffect } from 'react';
import { useVariables } from '@gitroom/react/helpers/variable.context';
import { useIsPreview } from '@gitroom/frontend/components/layout/skip.on.preview';
import { initializeSentryClient } from '@gitroom/react/sentry/initialize.sentry.client';

export const SentryComponent: FC<{ children: ReactNode }> = ({ children }) => {
  const { sentryDsn: dsn, environment } = useVariables();

  const isPreview = useIsPreview();

  // Traces, replays and errors all carry the address of the page. Not started
  // later either, when a client moves on: a trace goes back to the first page.
  useEffect(() => {
    if (!dsn || isPreview) {
      return;
    }

    initializeSentryClient(environment, dsn);
  }, [dsn]);

  // Always render children - don't block the app
  return <>{children}</>;
};
