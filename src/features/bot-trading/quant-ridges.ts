/** Smoothed shapes for the strategy screen. No value here is a trading quote or an exact replay result. */
import { QUANT_FAMILIES, type QuantAtlasMarket, type QuantFamily } from '@/features/bot-trading/quant-loop';

export interface StrategyRidge {
  family: QuantFamily;
  amount: string;
  total: number;
  passed: number;
  first: number[];
  second: number[];
  bands: Record<'first' | 'second', number[]>;
}

export const RIDGE_STEPS = 192;
export const RIDGE_BANDS = 20;
export const RIDGE_BANDWIDTH = 0.045;

/** Bin the individual screens, independently of the smoothed curves. The left boundary includes ties. */
function histogram(values: number[], limit: number): number[] {
  const counts = Array<number>(RIDGE_BANDS).fill(0);
  const step = (2 * limit) / RIDGE_BANDS;
  for (const value of values) counts[Math.floor(value / step) + RIDGE_BANDS / 2]++;
  return counts;
}

/** Sample the distribution on a common signed axis, normalizing each profile to its own peak. */
function density(values: number[], limit: number): number[] {
  const ys = Array.from({ length: RIDGE_STEPS + 1 }, (_, index) => {
    const x = index / RIDGE_STEPS;
    return values.reduce((sum, value) => {
      const delta = (x - (0.5 + value / (2 * limit))) / RIDGE_BANDWIDTH;
      return sum + Math.exp(-0.5 * delta * delta);
    }, 0);
  });
  const max = Math.max(...ys);
  return ys.map((y) => y / max);
}

/** Each entry belongs to one idea and order size. Use the same scale when comparing the two halves. */
export function buildRidges(atlas: QuantAtlasMarket): { rows: StrategyRidge[]; limit: number } {
  const { entries } = atlas;
  const extent = entries.reduce((size, item) => Math.max(size, Math.abs(item.first), Math.abs(item.second)), 0);
  const limit = Math.max(20, Math.ceil((extent * 1.12) / 20) * 20);
  if (!Number.isFinite(2 * limit)) return { rows: [], limit: 0 };
  const rows: StrategyRidge[] = [];
  for (const family of QUANT_FAMILIES) {
    const items = entries.filter((item) => item.family === family);
    for (const amount of new Set(items.map((item) => item.amount))) {
      const group = items.filter((item) => item.amount === amount);
      const first = group.map((item) => item.first);
      const second = group.map((item) => item.second);
      rows.push({
        family,
        amount,
        total: group.length,
        passed: group.filter((item) => item.robust).length,
        first: density(first, limit),
        second: density(second, limit),
        bands: { first: histogram(first, limit), second: histogram(second, limit) },
      });
    }
  }
  return { rows, limit };
}

/** Interpolate along the same straight segments as the GPU and SVG profiles. */
export function ridgeHeight(profile: number[], position: number): number {
  const index = Math.min(1, Math.max(0, position)) * RIDGE_STEPS;
  const left = Math.floor(index);
  const fraction = index - left;
  return profile[left] * (1 - fraction) + profile[Math.ceil(index)] * fraction;
}

/** Normalized perspective projection shared by the shader, SVG fallback and pointer inspection. */
export function ridgePlane(index: number, count: number) {
  const depth = count > 1 ? index / (count - 1) : 0.65;
  return {
    x: 0.155 - 0.12 * depth,
    base: 0.275 + depth * 0.615,
    width: 0.81 + 0.055 * depth,
    height: 0.206 + 0.075 * depth,
    depth,
  };
}
