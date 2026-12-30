import { BarChart, CandlestickChart, LineChart } from 'echarts/charts';
import { DatasetComponent, MarkLineComponent, MarkPointComponent } from 'echarts/components';
import { use } from 'echarts/core';
import { expect, it, vi } from 'vitest';

vi.mock('echarts/core', () => ({ use: vi.fn() }));
vi.mock('vue-echarts', () => ({ default: {} }));

it('registers widget charts, datasets, price levels and trade markers on first import', async () => {
  expect(use).not.toHaveBeenCalled();
  await import('@/lib/echarts/component');

  expect(use).toHaveBeenCalledExactlyOnceWith(
    expect.arrayContaining([
      BarChart,
      CandlestickChart,
      LineChart,
      DatasetComponent,
      MarkLineComponent,
      MarkPointComponent,
    ])
  );
});
