'use client';

import { FC, useEffect, useRef } from 'react';
import DrawChart from 'chart.js/auto';
import useCookie from 'react-use-cookie';
import { newDayjs } from '@gitroom/frontend/components/layout/set.timezone';

const FONT = { family: 'Geist, sans-serif', size: 12 };

// Providers send a day, or their own words for a period
const dayLabel = (date: string) => {
  const day = newDayjs(date);
  return day.isValid() ? day.format('D MMM') : date;
};

// One metric, a point per day. The large one has axes, the small one only the line.
export const GlassChart: FC<{
  data: { total: number; date: string }[];
  format: (value: number) => string;
  axes?: boolean;
}> = ({ data, format, axes }) => {
  const [mode] = useCookie('mode', 'dark');
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = ref.current!;
    const token = (name: string) =>
      getComputedStyle(canvas).getPropertyValue(name).trim();
    const color = token(axes ? '--chart-main' : '--chart-quiet');
    const fill = canvas
      .getContext('2d')!
      .createLinearGradient(0, 0, 0, axes ? 340 : 100);
    fill.addColorStop(0, `${color}47`);
    fill.addColorStop(1, `${color}00`);
    // a single day still needs two points to draw a line
    const points = data.length === 1 ? [data[0], data[0]] : data;

    const chart = new DrawChart(canvas, {
      type: 'line',
      data: {
        labels: points.map((point) => dayLabel(point.date)),
        datasets: [
          {
            data: points.map((point) => Number(point.total)),
            borderColor: color,
            borderWidth: 2,
            backgroundColor: fill,
            fill: true,
            pointRadius: 0,
            pointHoverRadius: 5,
            pointHoverBackgroundColor: color,
          },
        ],
      },
      options: {
        maintainAspectRatio: false,
        animation: false,
        interaction: { mode: 'index', intersect: false },
        scales: {
          y: {
            display: !!axes,
            beginAtZero: true,
            border: { display: false },
            grid: { color: token('--glass-line') },
            ticks: {
              color: token('--glass-muted'),
              font: FONT,
              maxTicksLimit: 5,
              padding: 12,
              callback: (value) => format(Number(value)),
            },
          },
          x: {
            display: !!axes,
            grid: { display: false },
            border: { display: false },
            ticks: {
              color: token('--glass-muted'),
              font: FONT,
              maxTicksLimit: 6,
              maxRotation: 0,
            },
          },
        },
        plugins: {
          legend: { display: false },
          tooltip: {
            backgroundColor: token('--glass-on'),
            titleColor: token('--glass-on-text'),
            bodyColor: token('--glass-on-text'),
            titleFont: { ...FONT, weight: 'normal' },
            bodyFont: { ...FONT, size: 14, weight: 'bold' },
            padding: 10,
            cornerRadius: 12,
            displayColors: false,
            callbacks: { label: (item) => format(Number(item.raw)) },
          },
        },
      },
    });
    return () => chart.destroy();
    // the colours are read when the chart is drawn, so a new theme draws it again
  }, [data, axes, mode, format]);

  return <canvas className="w-full h-full" ref={ref} />;
};
