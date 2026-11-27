'use client';

import { FC } from 'react';
import useSWR from 'swr';
import { useFetch } from '@gitroom/helpers/utils/custom.fetch';
import { useT } from '@gitroom/react/translation/get.transation.service.client';

export interface FoundingMembership {
  member: boolean;
  period?: 'MONTHLY' | 'YEARLY' | null;
  percent?: number | null;
}

export const useFoundingMembership = () => {
  const fetch = useFetch();
  return useSWR<FoundingMembership>('/billing/founding', async () =>
    (await fetch('/billing/founding')).json()
  );
};

type Translate = (key: string, fallback: string) => string;

/** Added to the cancel confirmation for founding members. */
export const foundingCancelWarning = (
  t: Translate,
  membership?: FoundingMembership
) =>
  membership?.member
    ? t(
        'billing_founding_cancel_warning',
        "You're a founding member. If you cancel, your founding price ends for good — it won't come back if you subscribe again."
      )
    : '';

/** On the billing page, for founding members (design B). */
export const FoundingMemberCard: FC<{ membership?: FoundingMembership }> = ({
  membership,
}) => {
  const t = useT();
  if (!membership?.member) {
    return null;
  }
  return (
    <div
      role="status"
      className="flex items-center gap-[16px] rounded-[12px] border border-newColColor bg-boxFocused px-[16px] py-[12px] text-[14px] mobile:flex-col mobile:items-start"
    >
      <span className="rounded-full bg-btnPrimary px-[10px] py-[4px] font-mono text-[11px] uppercase tracking-[0.12em] text-white">
        {t('billing_founding_member', 'Founding member')}
      </span>
      <span>
        {membership.percent
          ? `${membership.percent}% ${
              membership.period === 'YEARLY'
                ? t('billing_founding_off_yearly', 'off yearly')
                : t('billing_founding_off_monthly', 'off monthly')
            } — `
          : ''}
        {t(
          'billing_founding_kept_while',
          "your founding price is kept for as long as you're subscribed."
        )}
      </span>
    </div>
  );
};
