/**
 * @jest-environment @happy-dom/jest-environment
 */
import { createElement } from 'react';
import { act, cleanup, render, waitFor } from '@testing-library/react';

const mockCharts: any[] = [];
const mockDestroy = jest.fn();
jest.mock('chart.js/auto', () => ({
  __esModule: true,
  default: class {
    destroy = mockDestroy;
    constructor(_canvas: unknown, config: unknown) {
      mockCharts.push(config);
    }
  },
}));
jest.mock('@gitroom/frontend/components/layout/set.timezone', () => ({
  newDayjs: (date: string) => jest.requireActual('dayjs')(date),
}));

import { GlassChart } from '@gitroom/frontend/components/analytics/glass.chart';
import { modeEmitter } from '@gitroom/frontend/components/layout/mode.component';

const format = (value: number) => `${value}s`;
const show = async (props: any = {}) => {
  const view = render(
    createElement(GlassChart, {
      data: [
        { total: 1, date: '2026-12-01' },
        { total: 2, date: '2026-12-02' },
      ],
      format,
      ...props,
    })
  );
  await waitFor(() => expect(mockCharts).toHaveLength(1));
  return view;
};

describe('GlassChart', () => {
  beforeEach(() => {
    mockCharts.length = 0;
    mockDestroy.mockReset();
    HTMLCanvasElement.prototype.getContext = (() => ({
      createLinearGradient: () => ({ addColorStop: jest.fn() }),
    })) as any;
  });
  afterEach(cleanup);

  it('draws a point per day, also when the numbers are text', async () => {
    await show({
      data: [
        { total: '10', date: '2026-12-01' },
        { total: '20', date: 'Last week' },
      ],
    });

    expect(mockCharts[0].data.labels).toEqual(['1 Dec', 'Last week']);
    expect(mockCharts[0].data.datasets[0].data).toEqual([10, 20]);
  });

  it('a single day still gives a line', async () => {
    await show({ data: [{ total: 5, date: '2026-12-01' }] });

    expect(mockCharts[0].data.datasets[0].data).toEqual([5, 5]);
  });

  it.each([true, false])('axes: %p', async (axes) => {
    await show({ axes });
    const { scales, plugins } = mockCharts[0].options;

    expect([scales.x.display, scales.y.display]).toEqual([axes, axes]);
    expect(scales.y.ticks.callback('30')).toBe('30s');
    expect(plugins.tooltip.callbacks.label({ raw: 12 })).toBe('12s');
  });

  it('is drawn again in the colours of a new theme, and cleaned up', async () => {
    const { unmount } = await show();
    act(() => void modeEmitter.emit('mode', 'light'));
    await waitFor(() => expect(mockCharts).toHaveLength(2));
    expect(mockDestroy).toHaveBeenCalledTimes(1);

    unmount();
    expect(mockDestroy).toHaveBeenCalledTimes(2);
    expect(modeEmitter.listenerCount('mode')).toBe(0);
  });
});
