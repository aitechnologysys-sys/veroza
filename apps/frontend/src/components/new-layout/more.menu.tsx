'use client';

import { FC, useRef, useState } from 'react';
import clsx from 'clsx';
import { useClickOutside } from '@mantine/hooks';
import { useT } from '@gitroom/react/translation/get.transation.service.client';
import ModeComponent from '@gitroom/frontend/components/layout/mode.component';
import { StreakComponent } from '@gitroom/frontend/components/layout/streak.component';
import { InvoicesComponent } from '@gitroom/frontend/components/layout/invoices.component';
import { LanguageComponent } from '@gitroom/frontend/components/layout/language.component';
import { ChromeExtensionComponent } from '@gitroom/frontend/components/layout/chrome.extension.component';
import { SourceCodeComponent } from '@gitroom/frontend/components/layout/source.code.component';
import { AttachToFeedbackIcon } from '@gitroom/frontend/components/new-layout/sentry.feedback.component';

export const MoreMenu: FC = () => {
  const t = useT();
  const [open, setOpen] = useState(false);
  const ref = useClickOutside<HTMLDivElement>(() => setOpen(false));
  const button = useRef<HTMLButtonElement>(null);

  return (
    <div
      className="relative"
      ref={ref}
      onKeyDown={(event) => {
        if (open && event.key === 'Escape') {
          setOpen(false);
          button.current?.focus();
        }
      }}
    >
      <button
        ref={button}
        type="button"
        className="glass-round"
        aria-label={t('more_options', 'More options')}
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor">
          <circle cx="5" cy="12" r="1.8" />
          <circle cx="12" cy="12" r="1.8" />
          <circle cx="19" cy="12" r="1.8" />
        </svg>
      </button>
      {/* only hidden while closed: the feedback button is wired up once, when it mounts */}
      <div
        className={clsx(
          'absolute end-0 top-[100%] mt-[8px] w-[240px] p-[8px] flex flex-col rounded-[16px] border border-glassLine bg-newBgColorInner menu-shadow text-[14px] child:px-[12px] child:h-[44px] child:rounded-[10px] child-hover:bg-boxHover',
          !open && '!hidden'
        )}
        onClick={() => setOpen(false)}
      >
        {/* on phones the header has no room for it */}
        <ModeComponent
          label={t('light_or_dark', 'Light or dark')}
          className="!hidden mobile:!flex"
        />
        <StreakComponent label={t('posting_streak', 'Posting streak')} />
        <InvoicesComponent label={t('billing_history', 'Billing History')} />
        <LanguageComponent label={t('language', 'Language')} />
        <ChromeExtensionComponent />
        <AttachToFeedbackIcon label={t('send_feedback', 'Send feedback')} />
        <SourceCodeComponent />
      </div>
    </div>
  );
};
