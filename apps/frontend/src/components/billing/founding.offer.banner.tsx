'use client';

import { FC } from 'react';
import clsx from 'clsx';
import { useT } from '@gitroom/react/translation/get.transation.service.client';

export interface FoundingOffer {
  percent: number;
  period: 'MONTHLY' | 'YEARLY';
}

// Any claimed seat stays visible, even 1 of 100.
const meterWidth = (claimed: number, total: number) =>
  claimed > 0 ? `max(8px, ${(claimed / total) * 100}%)` : '0%';

/** Founding offer on the paywall (design B: one big number). */
export const FoundingOfferBanner: FC<{
  offer: FoundingOffer;
  left?: number | null;
  total?: number;
  /** Inside the invitation card, which has its own border. */
  attached?: boolean;
}> = ({ offer, left, total = 100, attached }) => {
  const t = useT();
  return (
    <div
      role="region"
      aria-label={t('billing_founding_region', 'Founding offer')}
      className={clsx(
        'flex items-center gap-[20px] border-cardAccentBorder bg-accentSoft px-[22px] py-[18px] [@media(max-width:700px)]:flex-col [@media(max-width:700px)]:items-start [@media(max-width:700px)]:gap-[10px]',
        attached
          ? 'border-t'
          : 'mb-[24px] rounded-[16px] border mobile:flex-col mobile:items-start mobile:gap-[10px]'
      )}
    >
      <div className="w-[104px] shrink-0 font-serif text-[44px] font-[500] leading-none tabular-nums text-accentText mobile:w-auto">
        {offer.percent}%
      </div>
      <div className="flex-1 text-[14px] leading-[1.5]">
        {!attached && (
          <div className="font-mono text-[11px] uppercase tracking-[0.14em] text-accentText">
            {t('billing_founding_eyebrow', 'Founding 100')}
          </div>
        )}
        <div className="mt-[2px]">
          {t('billing_founding_pricing', 'Founding pricing:')}{' '}
          <strong className="font-[600]">
            {offer.percent}%{' '}
            {offer.period === 'YEARLY'
              ? t('billing_founding_off_yearly', 'off yearly')
              : t('billing_founding_off_monthly', 'off monthly')}
          </strong>
          {t('billing_founding_kept', ', for as long as you stay subscribed.')}{' '}
          <span className="text-newTextColor/80">
            {t(
              'billing_founding_applied',
              'Applied automatically at checkout.'
            )}
          </span>
        </div>
        {typeof left === 'number' && (
          <div className="mt-[12px]">
            <div
              role="meter"
              aria-label={t(
                'billing_founding_claimed',
                'Founding seats claimed'
              )}
              aria-valuemin={0}
              aria-valuemax={total}
              aria-valuenow={total - left}
              className="h-[4px] overflow-hidden rounded-full bg-newTextColor/15"
            >
              <div
                className="h-full rounded-full bg-btnPrimary"
                style={{ width: meterWidth(total - left, total) }}
              />
            </div>
            <div className="mt-[6px] font-mono text-[12px] tabular-nums text-newTextColor/80">
              {left} {t('billing_founding_of', 'of')} {total}{' '}
              {t('billing_founding_seats_left', 'seats left')}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

/** Shown when the last founding seats went while this customer was paying. */
export const FoundingSeatsTaken: FC = () => {
  const t = useT();
  return (
    <div
      role="status"
      className="mb-[24px] rounded-[16px] border border-newColColor px-[22px] py-[16px] text-[14px]"
    >
      {t(
        'billing_founding_taken',
        'The last founding seats were just taken. Your checkout now shows the regular price; nothing was charged.'
      )}
    </div>
  );
};
