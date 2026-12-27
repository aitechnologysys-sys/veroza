/**
 * @jest-environment @happy-dom/jest-environment
 */
import { render, screen } from '@testing-library/react';
import { SWRConfig } from 'swr';

const mockFetch = jest.fn();
jest.mock('@gitroom/helpers/utils/custom.fetch', () => ({
  useFetch: () => mockFetch,
}));
jest.mock('@gitroom/react/translation/get.transation.service.client', () => ({
  useT: () => (_key: string, fallback: string) => fallback,
}));
jest.mock('@gitroom/frontend/components/analytics/glass.chart', () => ({
  GlassChart: ({ axes, format }: any) =>
    `${axes ? '[large chart]' : '[small chart]'} axis ${format(0.5)}`,
}));
jest.mock('@gitroom/frontend/components/layout/loading', () => ({
  LoadingComponent: () => null,
}));

import { RenderAnalytics } from '@gitroom/frontend/components/platform-analytics/render.analytics';

const days = (...totals: number[]) =>
  totals.map((total, i) => ({ total, date: `2026-12-0${i + 1}` }));

const show = async (metric: Record<string, unknown>) => {
  mockFetch.mockResolvedValue({
    json: async () => [{ label: 'Metric', ...metric }],
  });
  const { container } = render(
    <SWRConfig value={{ provider: () => new Map() }}>
      <RenderAnalytics integration={{ id: 'channel' } as any} date={7} />
    </SWRConfig>
  );
  await screen.findByText('Metric');
  return container;
};

describe('RenderAnalytics', () => {
  it('adds up a normal metric', async () => {
    const card = await show({ data: days(1000, 234) });

    expect(card.textContent).toContain('1,234');
  });

  it('adds up numbers that arrive as text', async () => {
    const card = await show({
      data: [
        { total: '1000', date: '2026-12-01' },
        { total: '234', date: '2026-12-02' },
      ],
    });

    expect(card.textContent).toContain('1,234');
  });

  it('draws one large chart, for the first metric with days behind it', async () => {
    mockFetch.mockResolvedValue({
      json: async () => [
        { label: 'Followers', data: days(5) },
        { label: 'Views', data: days(1, 2) },
        { label: 'Likes', data: days(3, 4) },
      ],
    });
    const { container } = render(
      <SWRConfig value={{ provider: () => new Map() }}>
        <RenderAnalytics integration={{ id: 'channel' } as any} date={7} />
      </SWRConfig>
    );
    await screen.findByText('Views');

    expect(container.textContent!.match(/\[(large|small) chart\]/g)).toEqual([
      '[small chart]',
      '[large chart]',
      '[small chart]',
    ]);
  });

  it.each([
    [{}, 'axis 0.5'],
    [{ average: true }, 'axis 0.5%'],
    [{ average: true, unit: 'seconds' }, 'axis 1s'],
  ])('a step between two numbers stays readable on the axis: %p', async (metric, text) => {
    const card = await show({ ...metric, data: days(0, 1) });

    expect(card.textContent).toContain(text);
  });

  it.each([
    [{}, 'Metric0'],
    [{ average: true }, 'Metric0.00%'],
    [{ average: true, unit: 'seconds' }, 'Metric0s'],
  ])('a metric without any days (%p) shows zero and no chart', async (metric, text) => {
    const card = await show({ ...metric, data: undefined });

    expect(card.textContent).toBe(text);
  });

  it('a day without a number does not empty the total', async () => {
    const card = await show({ data: [...days(1000, 234), { date: '2026-12-03' }] });

    expect(card.textContent).toContain('1,234');
  });

  it('shows the average of a percentage', async () => {
    const card = await show({ average: true, data: days(40, 52) });

    expect(card.textContent).toContain('46.00%');
  });

  it.each([
    [[130, 138], '2m 14s'],
    [[40, 44], '42s'],
    [[60, 60], '1m 0s'],
  ])('shows an average of seconds %p as %s', async (totals, text) => {
    const card = await show({
      average: true,
      unit: 'seconds',
      data: days(...totals),
    });

    expect(card.textContent).toContain(text);
    expect(card.textContent).not.toContain('%');
  });

  it.each([
    ['a total', {}, '14.3%'],
    ['a percentage', { average: true }, '14.3pp'],
    ['a duration', { average: true, unit: 'seconds' }, '14.3%'],
  ])('shows the trend of %s', async (_name, metric, text) => {
    const card = await show({
      ...metric,
      percentageChange: 14.29,
      data: days(1, 2),
    });

    expect(card.textContent).toContain(text);
  });

  it.each([
    [12, false, 'good'],
    [-12, false, 'bad'],
    [12, true, 'bad'],
    [-12, true, 'good'],
  ])(
    'a change of %p, when lower is better: %p, looks %s',
    async (percentageChange, lowerIsBetter, look) => {
      const card = await show({
        percentageChange,
        lowerIsBetter,
        data: days(1, 2),
      });

      const colour = look === 'good' ? 'text-okText' : 'text-accentText';
      expect(
        screen.getByText('12.0%').parentElement!.className
      ).toContain(colour);
      expect(!!card.querySelector('.rotate-180')).toBe(percentageChange < 0);
    }
  );

  it.each([0, 0.04, undefined])('shows no trend for %p', async (percentageChange) => {
    const card = await show({ percentageChange, data: days(1, 2) });

    expect(card.textContent).not.toContain('%');
  });
});
