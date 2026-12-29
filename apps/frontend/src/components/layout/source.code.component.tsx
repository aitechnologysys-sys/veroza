'use client';

import { FC } from 'react';
import { useT } from '@gitroom/react/translation/get.transation.service.client';

// Required by the licence (AGPL, section 13): keep it visible to every user.
export const SourceCodeComponent: FC = () => {
  const t = useT();

  return (
    <a
      href="https://github.com/aitechnologysys-sys/veroza"
      target="_blank"
      rel="noopener noreferrer"
      className="flex items-center gap-[12px] hover:text-newTextColor"
    >
      <svg
        width="24"
        height="24"
        viewBox="0 0 24 24"
        fill="none"
        aria-hidden="true"
      >
        <path
          d="M8 7L3 12L8 17M16 7L21 12L16 17"
          stroke="currentColor"
          strokeWidth="1.5"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
      {t('source_code', 'Source code')}
    </a>
  );
};
