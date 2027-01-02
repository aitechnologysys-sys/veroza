'use client';

import { FC, useCallback, useEffect } from 'react';
import { useSearchParams } from 'next/navigation';
import { useLocalStorage } from '@mantine/hooks';

const KEEP_MS = 30 * 24 * 60 * 60 * 1000;

interface SavedCode {
  code: string;
  savedAt: number;
}

/** The influencer code this visitor came with or typed; '' when there is none. */
export const useInviteCode = () => {
  const [saved, setSaved] = useLocalStorage<SavedCode | null>({
    key: 'influencerCode',
    defaultValue: null,
    // Read at once, so the checkout isn't loaded first without the code.
    getInitialValueInEffect: false,
  });
  const code = saved && Date.now() - saved.savedAt < KEEP_MS ? saved.code : '';
  const setCode = useCallback(
    (next: string) => {
      const clean = next.trim().toUpperCase().slice(0, 20);
      setSaved(clean ? { code: clean, savedAt: Date.now() } : null);
    },
    [setSaved]
  );
  return { code, setCode };
};

/** Remembers the code of an invite link (/auth?invite=LENA); the newest wins. */
export const InviteSaver: FC = () => {
  const invite = useSearchParams().get('invite');
  const { setCode } = useInviteCode();

  useEffect(() => {
    if (invite?.trim()) {
      setCode(invite);
    }
  }, [invite]);

  return null;
};
