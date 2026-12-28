'use client';

import { FC, ReactNode } from 'react';
import { usePathname } from 'next/navigation';

// The address of a client's preview page contains the secret that approves the
// post, and tracking scripts report the whole address.
export const useIsPreview = () => !!usePathname()?.startsWith('/p/');

export const SkipOnPreview: FC<{ children: ReactNode }> = ({ children }) =>
  useIsPreview() ? null : <>{children}</>;
