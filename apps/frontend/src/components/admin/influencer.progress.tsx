import { FC } from 'react';
import clsx from 'clsx';
import type { InfluencerSummary } from '@gitroom/frontend/components/admin/influencer.form';

const STEPS_SHOWN = 4;

/** How far an influencer is on the way to their next free months. */
export const RewardProgress: FC<{ influencer: InfluencerSummary }> = ({
  influencer: { counted, waiting, trial, firstRewardAt, rewardEvery, ...rest },
}) => {
  // Free months already earned stay on the left; the next ones follow.
  const firstStep = Math.max(1, rest.freeMonths - STEPS_SHOWN + 2);
  const marks = Array.from(
    { length: STEPS_SHOWN },
    (_, index) => firstRewardAt + rewardEvery * (firstStep + index - 1)
  );
  const max = marks[marks.length - 1];
  const width = (customers: number) =>
    `${Math.min(100, (customers / max) * 100)}%`;
  const target = counted + rest.toNextFreeMonth;

  return (
    <div className="mt-[24px]">
      <div className="text-[14px]">
        <strong className="font-[600]">
          {counted} of {target}
        </strong>{' '}
        for free month {rest.freeMonths + 1}
      </div>
      <div
        role="meter"
        aria-label="Counted customers"
        aria-valuemin={0}
        aria-valuemax={target}
        aria-valuenow={counted}
        className="relative mt-[12px] h-[8px] rounded-full bg-newTextColor/15"
      >
        <div
          className="absolute inset-y-0 start-0 rounded-full bg-btnPrimary opacity-50"
          style={{ width: width(counted + waiting) }}
        />
        <div
          className="absolute inset-y-0 start-0 rounded-full bg-btnPrimary"
          style={{ width: width(counted) }}
        />
        {marks.map((mark) => (
          <span
            key={mark}
            style={{ insetInlineStart: width(mark) }}
            className="absolute -inset-y-[3px] -ms-px w-px bg-newTextColor/50"
          />
        ))}
      </div>
      <div className="relative mt-[6px] h-[18px] text-[13px] tabular-nums">
        {marks.map((mark) => (
          <span
            key={mark}
            style={{ insetInlineStart: width(mark) }}
            className={clsx(
              'absolute',
              mark === max ? '-translate-x-full' : '-translate-x-1/2',
              counted >= mark
                ? 'font-[600] text-accentText'
                : 'text-newTextColor/70'
            )}
          >
            {mark}
          </span>
        ))}
      </div>
      {waiting + trial > 0 && (
        <div className="mt-[8px] text-[13px] text-newTextColor/70">
          {waiting} more waiting out their 30 days, {trial} in trial
        </div>
      )}
    </div>
  );
};
