import dayjs from 'dayjs';
import {
  hasTrend,
  withTrends,
} from '@gitroom/nestjs-libraries/integrations/analytics.trend';

// One total per day, the last one `ago` days back
const series = (totals: any[], ago = 0) =>
  totals.map((total, i) => ({
    total,
    date: dayjs()
      .subtract(totals.length - 1 - i + ago, 'day')
      .format('YYYY-MM-DD'),
  }));

// The range counts its first and its last day: 1 is yesterday and today
const trend = (metric: any, days = 1) =>
  withTrends([{ label: 'Views', ...metric }], days)[0];

describe('withTrends', () => {
  it.each([
    ['up', [10, 10, 12, 12], 20],
    ['down', [10, 10, 5, 5], -50],
    ['level', [10, 10, 10, 10], 0],
  ])('compares the totals: %s', (_name, all, expected) => {
    const result = trend({ data: series(all) });

    expect(result.percentageChange).toBeCloseTo(expected);
    expect(result.data).toEqual(series(all).slice(2));
  });

  it('compares as many days as have arrived, not the whole range', () => {
    const { percentageChange, data } = trend(
      { data: series([99, 10, 10, 20, 20], 1) },
      2
    );

    expect(data.map(({ total }) => total)).toEqual([20, 20]);
    expect(percentageChange).toBeCloseTo(100);
  });

  it('gives a percentage metric its change in points', () => {
    expect(
      trend({ average: true, data: series([40, 44, 46, 46]) }).percentageChange
    ).toBeCloseTo(4);
  });

  it('gives a duration its change in percent', () => {
    expect(
      trend({
        average: true,
        unit: 'seconds',
        data: series([100, 100, 110, 110]),
      }).percentageChange
    ).toBeCloseTo(10);
  });

  it('reads totals that arrive as text', () => {
    expect(
      trend({ data: series(['10', '10', '20', '20']) }).percentageChange
    ).toBeCloseTo(100);
  });

  it.each([
    ['the days before were all zero', series([0, 0, 5, 5]), 2],
    ['some of the days before are missing', series([5, 5, 5]), 2],
    ['only the chosen days arrived', series([5, 5]), 2],
    ['a single day arrived', series([5]), 1],
    ['no data', undefined, 0],
  ])('has no trend when %s, but keeps the numbers', (_name, all, kept) => {
    const { percentageChange, data } = trend({ data: all });

    expect(percentageChange).toBe(0);
    expect(data).toHaveLength(kept);
  });
});

describe('hasTrend', () => {
  afterEach(() => {
    delete process.env.YOUTUBE_TREND_ENABLED;
  });

  it('only YouTube, and only when it is switched on', () => {
    expect(hasTrend('youtube')).toBe(false);

    process.env.YOUTUBE_TREND_ENABLED = 'true';
    expect(hasTrend('youtube')).toBe(true);
    expect(hasTrend('tiktok')).toBe(false);
  });
});
