import { withTrends } from '@gitroom/nestjs-libraries/integrations/analytics.trend';

const DAY = 24 * 60 * 60 * 1000;

const series = (totals: any[], first = '2026-12-01') =>
  totals.map((total, i) => ({
    total,
    date: new Date(Date.parse(first) + i * DAY).toISOString().slice(0, 10),
  }));

const trend = (current: any, longer: any) =>
  withTrends(
    [{ label: 'Views', ...current }],
    [{ label: 'Views', ...longer }]
  )[0].percentageChange;

describe('withTrends', () => {
  it.each([
    ['up', [10, 10, 12, 12], 20],
    ['down', [10, 10, 5, 5], -50],
    ['level', [10, 10, 10, 10], 0],
  ])('compares the totals: %s', (_name, all, expected) => {
    expect(
      trend(
        { data: series(all.slice(2), '2026-12-03') },
        { data: series(all) }
      )
    ).toBeCloseTo(expected);
  });

  it('compares as many days as have arrived, not the whole range', () => {
    expect(
      trend(
        { data: series([20, 20], '2026-12-04') },
        { data: series([99, 10, 10, 20, 20]) }
      )
    ).toBeCloseTo(100);
  });

  it('gives a percentage metric its change in points', () => {
    expect(
      trend(
        { average: true, data: series([46, 46], '2026-12-03') },
        { average: true, data: series([40, 44, 46, 46]) }
      )
    ).toBeCloseTo(4);
  });

  it('gives a duration its change in percent', () => {
    const seconds = { average: true, unit: 'seconds' };
    expect(
      trend(
        { ...seconds, data: series([110, 110], '2026-12-03') },
        { ...seconds, data: series([100, 100, 110, 110]) }
      )
    ).toBeCloseTo(10);
  });

  it('reads totals that arrive as text', () => {
    expect(
      trend(
        { data: series(['20', '20'], '2026-12-03') },
        { data: series(['10', '10', '20', '20']) }
      )
    ).toBeCloseTo(100);
  });

  it.each([
    ['the days before were all zero', series([0, 0, 5, 5])],
    ['some of the days before are missing', series([5, 5, 5], '2026-12-02')],
    ['the longer range has no days', []],
    ['the longer range has no data at all', undefined],
  ])('has no trend when %s', (_name, longer) => {
    expect(
      trend({ data: series([5, 5], '2026-12-03') }, { data: longer })
    ).toBe(0);
  });

  it.each([
    ['a single total', series([5], '2026-12-04')],
    ['no data', undefined],
  ])('has no trend for %s', (_name, data) => {
    expect(trend({ data }, { data: series([1, 2, 3, 4]) })).toBe(0);
  });

  it('keeps the numbers of a metric missing from the longer range', () => {
    const views = { label: 'Views', data: series([1, 2]) };

    expect(withTrends([views], [])).toEqual([{ ...views, percentageChange: 0 }]);
  });
});
