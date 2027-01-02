'use client';

import { FC } from 'react';
import clsx from 'clsx';
import { useT } from '@gitroom/react/translation/get.transation.service.client';

/** "23.20", or "29" when there are no cents. */
export const foundingPrice = (full: number, percent?: number | null) => {
  const price = percent ? Math.round(full * (100 - percent)) / 100 : full;
  return Number.isInteger(price) ? String(price) : price.toFixed(2);
};

// "$23" large and ".20" small, so a founding price fits the card on one line;
// a yearly founding price ("$152.90") steps down a size.
export const PriceFigure: FC<{ price: string }> = ({ price }) => {
  const [whole, cents] = price.split('.');
  return (
    <span
      className={clsx(
        'font-[600]',
        cents && whole.length > 2
          ? 'text-[36px] mobile:text-[26px]'
          : 'text-[44px] mobile:text-[30px]'
      )}
    >
      ${whole}
      {cents && (
        <span className="text-[24px] mobile:text-[18px]">.{cents}</span>
      )}
    </span>
  );
};

// The period toggle's discount pill while founding pricing applies;
// Ember only on the selected period.
export const FoundingPill: FC<{ percent: number; active: boolean }> = ({
  percent,
  active,
}) => (
  <span
    className={clsx(
      'ms-[8px] rounded-[8px] px-[6px] py-[1px] font-mono text-[12px] tabular-nums mobile:hidden',
      active ? 'bg-accentSoft text-accentText' : 'text-newTextColor/75'
    )}
  >
    −{percent}%
  </span>
);

/** The struck regular price and the founding tag under a founding price. */
export const FoundingPriceLine: FC<{
  regular: number;
  percent: number;
  /** On the Ember gradient of the current plan card. */
  inverted?: boolean;
  /** Whose discount it is; the founding offer when left out. */
  label?: string;
}> = ({ regular, percent, inverted, label }) => {
  const t = useT();
  return (
    <div className="flex min-w-0 items-center gap-[8px] whitespace-nowrap font-mono text-[12px] tabular-nums mobile:gap-[5px]">
      <span
        className={clsx(
          'line-through',
          inverted ? 'text-white' : 'text-newTextColor/70'
        )}
      >
        ${regular}
      </span>
      <span
        className={clsx(
          'flex min-w-0 gap-[0.6em] uppercase tracking-[0.08em] mobile:tracking-normal',
          // full white: anything less is under 4.5:1 on solid Ember
          inverted ? 'text-white' : 'text-newTextColor/70'
        )}
      >
        <span className="truncate">
          {label || t('billing_founding_label', 'Founding')}
        </span>{' '}
        <span className={inverted ? 'text-white' : 'text-accentText'}>
          −{percent}%
        </span>
      </span>
    </div>
  );
};
