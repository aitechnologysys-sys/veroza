'use client';

import { FC } from 'react';
import useSWR from 'swr';
import { useFetch } from '@gitroom/helpers/utils/custom.fetch';
import { useT } from '@gitroom/react/translation/get.transation.service.client';
import { Button } from '@gitroom/react/form/button';
import { useModals } from '@gitroom/frontend/components/layout/new-modal';
import { fromUtc } from '@gitroom/frontend/components/layout/set.timezone';

type Period = 'MONTHLY' | 'YEARLY';

export interface FoundingMembership {
  member: boolean;
  period?: Period | null;
  percent?: number | null;
  percents?: Record<Period, number> | null;
  /** An influencer code's discount, for customers without the founding price. */
  invite?: { percent: number; endsAt: string | null };
}

export const useFoundingMembership = () => {
  const fetch = useFetch();
  return useSWR<FoundingMembership>('/billing/founding', async () =>
    (await fetch('/billing/founding')).json()
  );
};

/**
 * The percent off a billing-page plan card shows, never on the FREE card: a
 * member's founding percent (when the coupons' percents are known), or else
 * the influencer discount, which Stripe keeps on a change of plan or period.
 */
export const planDiscountPercent = (
  membership: FoundingMembership | undefined,
  planName: string,
  period: Period
) => {
  if (!membership || planName === 'FREE') {
    return undefined;
  }
  return membership.member
    ? membership.percents?.[period] ?? undefined
    : membership.invite?.percent;
};

type Translate = (key: string, fallback: string) => string;

const offLabel = (t: Translate, membership: FoundingMembership) =>
  membership.percent
    ? `${membership.percent}% ${
        membership.period === 'YEARLY'
          ? t('billing_founding_off_yearly', 'off yearly')
          : t('billing_founding_off_monthly', 'off monthly')
      }`
    : '';

/** On the billing page, for founding members (design B). */
export const FoundingMemberCard: FC<{
  membership?: FoundingMembership;
  /** The period the plan cards show; when it isn't theirs, say its discount. */
  viewing?: Period;
}> = ({ membership, viewing }) => {
  const t = useT();
  if (!membership?.member) {
    return null;
  }
  const off = offLabel(t, membership);
  const otherPercent =
    viewing && membership.period && viewing !== membership.period
      ? membership.percents?.[viewing]
      : undefined;
  return (
    <div
      role="status"
      className="flex items-center gap-[16px] rounded-[12px] border border-cardAccentBorder bg-accentSoft px-[16px] py-[12px] text-[14px] mobile:flex-col mobile:items-start"
    >
      <span className="rounded-full border border-cardAccentBorder bg-accentSoft px-[10px] py-[4px] font-mono text-[11px] uppercase tracking-[0.12em] text-accentText">
        {t('billing_founding_member', 'Founding member')}
      </span>
      <span>
        {off ? `${off} — ` : ''}
        {t(
          'billing_founding_kept_while',
          "your founding price is kept for as long as you're subscribed."
        )}
        {!!otherPercent && (
          <strong className="font-[600]">
            {' '}
            {viewing === 'YEARLY'
              ? t('billing_founding_on_yearly', 'On yearly, your founding discount is')
              : t('billing_founding_on_monthly', 'On monthly, your founding discount is')}{' '}
            {otherPercent}%.
          </strong>
        )}
      </span>
    </div>
  );
};

/** On the billing page, for customers who pay with an influencer code. */
export const InviteDiscountNote: FC<{ membership?: FoundingMembership }> = ({
  membership,
}) => {
  const t = useT();
  if (!membership?.invite?.endsAt) {
    return null;
  }
  const { percent, endsAt } = membership.invite;
  return (
    <div
      role="status"
      className="rounded-[12px] border border-cardAccentBorder bg-accentSoft px-[16px] py-[12px] text-[14px]"
    >
      {t(
        'billing_invite_until',
        'Your creator code takes {{percent}}% off until {{date}}. After that you pay the regular price.',
        { percent, date: fromUtc(endsAt).format('D MMM, YYYY') }
      )}
    </div>
  );
};

export const FoundingCancelDialog: FC<{
  membership: FoundingMembership;
  notes: string[];
  resolve: (cancel: boolean) => void;
}> = ({ membership, notes, resolve }) => {
  const t = useT();
  const { closeCurrent } = useModals();
  const answer = (cancel: boolean) => () => {
    resolve(cancel);
    closeCurrent();
  };
  const off = offLabel(t, membership);
  return (
    <div className="flex max-w-[520px] flex-col gap-[16px] text-[14px] leading-[1.5]">
      <div
        role="alert"
        className="rounded-[12px] bg-warnSoft px-[16px] py-[12px] text-warnText"
      >
        <div className="font-mono text-[11px] uppercase tracking-[0.14em]">
          {t('billing_founding_member', 'Founding member')}
          {off ? ` · ${off}` : ''}
        </div>
        <div className="mt-[4px] text-[15px] font-[500]">
          {t(
            'billing_founding_cancel_warning',
            "If you cancel, your founding price ends for good — it won't come back if you subscribe again."
          )}
        </div>
      </div>
      {notes.map((note) => (
        <div key={note} className="text-newTextColor/80">
          {note}
        </div>
      ))}
      <div className="flex gap-[12px] mobile:flex-col">
        <Button onClick={answer(false)}>
          {t('billing_founding_keep', 'Keep my founding price')}
        </Button>
        <Button
          secondary
          className="!border-newColColor"
          onClick={answer(true)}
        >
          {t('billing_founding_cancel_anyway', 'Cancel anyway')}
        </Button>
      </div>
    </div>
  );
};

/**
 * The cancel confirmation for founding members. Resolves true to cancel;
 * closing the dialog keeps the subscription.
 */
export const confirmFoundingCancel = (
  openModal: ReturnType<typeof useModals>['openModal'],
  title: string,
  membership: FoundingMembership,
  notes: string[]
) =>
  new Promise<boolean>((resolve) => {
    openModal({
      title,
      askClose: false,
      onClose: () => resolve(false),
      children: (
        <FoundingCancelDialog
          membership={membership}
          notes={notes}
          resolve={resolve}
        />
      ),
    });
  });
