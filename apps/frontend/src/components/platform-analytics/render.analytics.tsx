import { FC, useCallback, useMemo, useState } from 'react';
import { Integration } from '@prisma/client';
import useSWR from 'swr';
import { useFetch } from '@gitroom/helpers/utils/custom.fetch';
import clsx from 'clsx';
import { GlassChart } from '@gitroom/frontend/components/analytics/glass.chart';
import { LoadingComponent } from '@gitroom/frontend/components/layout/loading';
import { useT } from '@gitroom/react/translation/get.transation.service.client';

interface AnalyticsDataItem {
  label: string;
  data: Array<{ total: number; date: string }>;
  average?: boolean;
  unit?: 'seconds';
  lowerIsBetter?: boolean;
  percentageChange?: number;
}

const formatSeconds = (value: number) => {
  const seconds = Math.round(value);
  const minutes = Math.floor(seconds / 60);
  return minutes ? `${minutes}m ${seconds % 60}s` : `${seconds}s`;
};

const TrendIndicator: FC<{
  value: number;
  points: boolean;
  lowerIsBetter?: boolean;
}> = ({ value, points, lowerIsBetter }) => {
  const displayValue = Math.abs(value).toFixed(1);
  if (displayValue === '0.0') return null;

  const isPositive = value > 0;
  const isGood = isPositive !== !!lowerIsBetter;

  return (
    <div
      className={`flex items-center gap-[4px] text-[13px] font-medium ${
        isGood ? 'text-okText' : 'text-accentText'
      }`}
    >
      <svg
        width="12"
        height="12"
        viewBox="0 0 12 12"
        fill="none"
        className={isPositive ? '' : 'rotate-180'}
      >
        <path
          d="M6 2.5L10 7.5H2L6 2.5Z"
          fill="currentColor"
        />
      </svg>
      <span>
        {displayValue}
        {points ? 'pp' : '%'}
      </span>
    </div>
  );
};

// a quiet channel can send a metric without any days
export const withDays = (metrics: any) =>
  Array.isArray(metrics)
    ? metrics.map((p) => ({ ...p, data: p.data || [] }))
    : metrics;

const formatTotal = (item: AnalyticsDataItem, value: number) => {
  if (item.unit === 'seconds') {
    return formatSeconds(value);
  }
  if (item.average) {
    return value.toFixed(2) + '%';
  }
  return new Intl.NumberFormat().format(Math.round(value));
};

// A step on the axis can be a fraction: rounded, it would show twice
const formatPoint = (item: AnalyticsDataItem, value: number) => {
  if (item.unit === 'seconds') {
    return formatSeconds(value);
  }
  const text = new Intl.NumberFormat(undefined, {
    maximumFractionDigits: 2,
  }).format(value);
  return item.average ? `${text}%` : text;
};

const totalOf = (item: AnalyticsDataItem) =>
  formatTotal(
    item,
    item.data.reduce(
      // most providers send the numbers as text, and some skip a day
      (acc: number, curr: { total?: number | string }) =>
        acc + (Number(curr.total) || 0),
      0
    ) / ((item.average && item.data.length) || 1)
  );

// The first metric with days behind it is the large one, the rest are small
export const AnalyticsCard: FC<{
  item: AnalyticsDataItem;
  large: boolean;
  note?: string;
  className?: string;
}> = ({ item, large, note, className }) => {
  const total = useMemo(() => totalOf(item), [item]);
  const format = useCallback(
    (value: number) => formatPoint(item, value),
    [item]
  );

  return (
    <div
      className={clsx(
        'glass flex flex-col min-w-0 rounded-[24px] p-[24px] mobile:p-[16px]',
        className ||
          (large &&
            'sm:col-span-2 lg:row-span-2 min-h-[420px] mobile:min-h-[320px]')
      )}
    >
      <div
        className={clsx(
          'flex justify-between gap-[12px]',
          large ? 'items-start' : 'flex-col gap-[8px]'
        )}
      >
        <div className="min-w-0">
          <div className="text-[16px] leading-[24px] font-[500]">
            {item.label}
          </div>
          {!!note && (
            <div className="truncate text-[13px] text-glassMuted">{note}</div>
          )}
        </div>
        <div
          className={clsx(
            'flex flex-wrap items-center gap-x-[12px]',
            large ? 'flex-row-reverse' : 'justify-between'
          )}
        >
          <div className="text-[32px] leading-[40px] font-[500] tracking-[-0.03em] tabular-nums">
            {total}
          </div>
          {item.percentageChange !== undefined && (
            <TrendIndicator
              value={item.percentageChange}
              points={!!item.average && item.unit !== 'seconds'}
              lowerIsBetter={item.lowerIsBetter}
            />
          )}
        </div>
      </div>
      {!!item.data.length && (
        <div
          className={clsx(
            'relative min-w-0',
            large ? 'flex-1 mt-[24px]' : 'h-[104px] mt-[12px]'
          )}
        >
          <div className="absolute inset-0">
            <GlassChart data={item.data} format={format} axes={large} />
          </div>
        </div>
      )}
    </div>
  );
};

const EmptyState: FC<{ onRefresh: () => void }> = ({ onRefresh }) => {
  const t = useT();

  return (
    <div className="col-span-full flex flex-col items-center justify-center glass rounded-[24px] min-h-[420px] px-[24px]">
      <div className="w-[48px] h-[48px] mb-[16px] rounded-full bg-accentSoft flex items-center justify-center">
        <svg
          width="24"
          height="24"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          className="text-accentText"
        >
          <path d="M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
          <path d="M12 8v4l2 2" />
        </svg>
      </div>
      <p className="text-[15px] text-glassMuted text-center mb-[12px]">
        {t(
          'this_channel_needs_to_be_refreshed',
          'This channel needs to be refreshed to display analytics'
        )}
      </p>
      <button
        onClick={onRefresh}
        className="inline-flex items-center gap-[6px] h-[44px] px-[20px] text-[14px] font-medium text-white bg-btnPrimary hover:brightness-110 rounded-full transition"
      >
        <svg
          width="16"
          height="16"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
        >
          <path d="M23 4v6h-6M1 20v-6h6" />
          <path d="M3.51 9a9 9 0 0114.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0020.49 15" />
        </svg>
        {t('refresh_channel', 'Refresh Channel')}
      </button>
    </div>
  );
};

export const RenderAnalytics: FC<{
  integration: Integration;
  date: number;
}> = (props) => {
  const { integration, date } = props;
  const [loading, setLoading] = useState(true);
  const fetch = useFetch();

  const load = useCallback(async () => {
    setLoading(true);
    const metrics = await (
      await fetch(`/analytics/${integration.id}?date=${date}`)
    ).json();
    setLoading(false);
    return withDays(metrics);
  }, [integration, date]);

  const { data } = useSWR(`/analytics-${integration?.id}-${date}`, load, {
    refreshInterval: 0,
    refreshWhenHidden: false,
    revalidateOnFocus: false,
    revalidateOnReconnect: false,
    revalidateIfStale: false,
    refreshWhenOffline: false,
    revalidateOnMount: true,
  });

  const refreshChannel = useCallback(
    (
        integrationData: Integration & {
          identifier: string;
        }
      ) =>
      async () => {
        const { url } = await (
          await fetch(
            `/integrations/social/${integrationData.identifier}?refresh=${integrationData.internalId}`,
            {
              method: 'GET',
            }
          )
        ).json();
        window.location.href = url;
      },
    []
  );

  const t = useT();

  const large = data?.findIndex((p: AnalyticsDataItem) => p.data.length > 1);

  if (loading) {
    return (
      <div className="glass rounded-[24px] h-full min-h-[420px] flex items-center justify-center">
        <LoadingComponent />
      </div>
    );
  }

  return (
    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-[16px]">
      {data?.length === 0 && (
        <EmptyState onRefresh={refreshChannel(integration as any)} />
      )}
      {data?.map((item: AnalyticsDataItem, index: number) => (
        <AnalyticsCard
          key={`analytics-${index}`}
          item={item}
          large={index === large}
        />
      ))}
    </div>
  );
};
