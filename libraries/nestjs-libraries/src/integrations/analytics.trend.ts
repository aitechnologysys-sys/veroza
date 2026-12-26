import dayjs from 'dayjs';
import { AnalyticsData } from '@gitroom/nestjs-libraries/integrations/social/social.integrations.interface';

// Channels that return one number per day and let us read twice the longest range.
// Confirm both on a live channel before adding one.
export const TREND_PROVIDERS = ['youtube'];

// The range counts its first and its last day, so twice the days is one short
export const daysForTrend = (days: number) => days * 2 + 1;

const DATE = 'YYYY-MM-DD';

const sum = (data: AnalyticsData['data']) =>
  data.reduce((all, day) => all + Number(day.total), 0);

const percentageChange = (
  metric: AnalyticsData,
  longer?: AnalyticsData
): number => {
  const current = metric.data || [];
  if (current.length < 2) {
    return 0;
  }

  // Counted from the days that arrived: the newest ones are often still missing
  const firstDay = dayjs(current[0].date);
  const length =
    dayjs(current[current.length - 1].date).diff(firstDay, 'day') + 1;
  const from = firstDay.subtract(length, 'day').format(DATE);
  const until = firstDay.format(DATE);
  const before = (longer?.data || []).filter(
    ({ date }) => date >= from && date < until
  );

  const previous = sum(before);
  if (before.length !== current.length || !previous) {
    return 0;
  }

  const difference = sum(current) - previous;
  const isPercentage = metric.average && metric.unit !== 'seconds';
  return isPercentage
    ? difference / current.length
    : (difference / previous) * 100;
};

export const withTrends = (
  metrics: AnalyticsData[],
  longerRange: AnalyticsData[]
): AnalyticsData[] =>
  metrics.map((metric) => ({
    ...metric,
    percentageChange: percentageChange(
      metric,
      longerRange.find(({ label }) => label === metric.label)
    ),
  }));
