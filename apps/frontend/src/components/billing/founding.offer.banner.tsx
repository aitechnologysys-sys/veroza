'use client';

import { FC } from 'react';
import { useT } from '@gitroom/react/translation/get.transation.service.client';

export interface FoundingOffer {
  percent: number;
  period: 'MONTHLY' | 'YEARLY';
}

/** Founding offer on the paywall (design B: one big number). */
export const FoundingOfferBanner: FC<{
  offer: FoundingOffer;
  left?: number | null;
  total?: number;
}> = ({ offer, left, total = 100 }) => {
  const t = useT();
  return (
    <div
      role="region"
      aria-label={t('billing_founding_region', 'Founding offer')}
      className="mb-[24px] flex items-center gap-[20px] rounded-[16px] border border-newColColor bg-boxFocused px-[22px] py-[18px] mobile:flex-col mobile:items-start mobile:gap-[10px]"
    >
      <div className="font-serif text-[44px] font-[500] leading-none text-btnPrimary">
        {offer.percent}%
      </div>
      <div className="flex-1 text-[14px] leading-[1.5]">
        <div className="font-mono text-[11px] uppercase tracking-[0.14em] text-btnPrimary">
          {t('billing_founding_eyebrow', 'Founding 100')}
        </div>
        <div className="mt-[2px]">
          {t('billing_founding_pricing', 'Founding pricing:')}{' '}
          <strong className="font-[600]">
            {offer.percent}%{' '}
            {offer.period === 'YEARLY'
              ? t('billing_founding_off_yearly', 'off yearly')
              : t('billing_founding_off_monthly', 'off monthly')}
          </strong>
          {t('billing_founding_kept', ', for as long as you stay subscribed.')}{' '}
          <span className="text-textItemBlur">
            {t('billing_founding_applied', 'Applied automatically at checkout.')}
          </span>
        </div>
      </div>
      {typeof left === 'number' && (
        <div className="whitespace-nowrap text-end font-mono text-[12px] tabular-nums">
          {left} / {total}
          <div className="text-textItemBlur">{t('billing_founding_left', 'seats left')}</div>
        </div>
      )}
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
