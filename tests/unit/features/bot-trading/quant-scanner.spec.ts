import { describe, expect, it, vi } from 'vitest';
import { drawScanner } from '@/features/bot-trading/quant-scanner';

const colors = {
  ink: [0.08, 0.08, 0.08],
  accent: [1, 0, 0.3],
  violet: [0.6, 0.1, 0.7],
  surface: [1, 1, 1],
} satisfies Parameters<typeof drawScanner>[4];

describe('historical study scanner', () => {
  it.each([
    [210, 250],
    [480, 250],
    [840, 308],
  ])('keeps all projected points inside the %i by %i field', (width, height) => {
    const paint = vi.fn<Parameters<typeof drawScanner>[5]>();
    for (const seconds of [0, 1.15, 2.4, 5.1]) {
      drawScanner(width, height, seconds, 0, colors, paint);
      const points = paint.mock.calls;
      expect(points.length).toBeGreaterThan(1500);
      expect(
        points.every(([x, y, r, , a]) => x >= 0 && x <= width && y >= 0 && y <= height && r > 0 && a >= 0 && a <= 1)
      ).toBe(true);
      expect(points.filter(([, , , color]) => color === colors.surface)).toHaveLength(14);
      paint.mockClear();
    }
  });

  it('blinks, contracts toward the feed and hands the canvas back without leaving a point', () => {
    const paint = vi.fn<Parameters<typeof drawScanner>[5]>();
    const visor = (time: number, phase: number) => {
      paint.mockClear();
      drawScanner(520, 250, time, phase, colors, paint);
      return paint.mock.calls.filter(([, , , color]) => color === colors.surface).map(([, y]) => y);
    };
    const open = visor(0, 0);
    const closed = visor(1.15, 0);
    expect(open[6] - open[0]).toBeGreaterThan(12);
    expect(closed[6]).toBeCloseTo(closed[0]);
    expect(visor(0, 0.5)[0]).toBeCloseTo(open[0] / 2);
    expect(visor(0, 1)).toHaveLength(0);
    expect(paint).not.toHaveBeenCalled();
  });
});
