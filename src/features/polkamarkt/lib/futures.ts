/**
 * Geometry of the "possible futures" fan shared by the animated art, its static fallback and the market cards.
 *
 * A market's chance is drawn as a bundle of threads leaving one point. Every thread is one possible future, and the
 * share of threads that end at YES equals the market's YES chance. This module is display-only: it never receives
 * token amounts, and an unknown chance stays unknown instead of being drawn as an even split.
 */

/** One thread per percent in the large art, so a 60% chance really is 60 threads. */
export const FUTURE_COUNT = 100;
/** Vertical centers of the two outcomes, as fractions of the art's height from the top. */
export const YES_PORT = 0.25;
export const NO_PORT = 0.75;
/** Share of the art's height that each outcome's threads cover where they land. */
export const PORT_SPREAD = 0.3;

const clamp = (value: number, min: number, max: number): number => Math.max(min, Math.min(max, value));

const smoothstep = (from: number, to: number, value: number): number => {
  const x = clamp((value - from) / (to - from), 0, 1);
  return x * x * (3 - 2 * x);
};

/** A repeatable pseudo-random number in [0, 1); the same thread keeps its shape on every visit. */
export function futureSeed(index: number, salt: number): number {
  const value = Math.sin(index * 127.1 + salt * 311.7) * 43758.5453;
  return value - Math.floor(value);
}

/**
 * Returns how many of `count` futures end in YES, or undefined when the chance is unknown or invalid.
 * A chance that is possible but tiny keeps one thread, and a near-certain one leaves one for the other side.
 */
export function yesFutures(probability?: number, count = FUTURE_COUNT): number | undefined {
  if (probability === undefined || !Number.isFinite(probability) || probability < 0 || probability > 100) {
    return undefined;
  }
  const rounded = Math.round((probability / 100) * count);
  if (probability > 0 && probability < 100) return clamp(rounded, 1, count - 1);
  return rounded;
}

/** Where a thread lands: YES threads fill the upper outcome from the top, NO threads the lower one. */
export function futureEnd(index: number, count: number, yes?: number): { y: number; outcome?: 'YES' | 'NO' } {
  if (yes === undefined) return { y: 0.08 + ((index + 0.5) / count) * 0.84 };
  const isYes = index < yes;
  const place = isYes ? (index + 0.5) / yes : (index - yes + 0.5) / (count - yes);
  return { y: (isYes ? YES_PORT : NO_PORT) + (place - 0.5) * PORT_SPREAD, outcome: isYes ? 'YES' : 'NO' };
}

export interface FutureThread {
  id: number;
  /** SVG path data in a `width` by `height` box. */
  path: string;
  /** Missing when the market's chance is unknown. */
  outcome?: 'YES' | 'NO';
}

/**
 * Builds the still version of the fan as SVG paths: one shared start on the left, then the outcomes on the right.
 */
export function futureThreads(options: {
  probability?: number;
  count: number;
  width: number;
  height: number;
  /** Left inset of the shared starting point. */
  startX?: number;
}): FutureThread[] {
  const { probability, count, width, height, startX = 0 } = options;
  const yes = yesFutures(probability, count);

  return Array.from({ length: count }, (_, index) => {
    const end = futureEnd(index, count, yes);
    const startY = 0.5 + (futureSeed(index, 1) - 0.5) * 0.06;
    const branch = 0.28 + futureSeed(index, 2) * 0.24;
    const sway = (futureSeed(index, 3) - 0.5) * 0.2;
    const x = (t: number): string => (startX + (width - startX) * t).toFixed(1);
    const y = (t: number): string => {
      const settled = smoothstep(branch - 0.26, branch + 0.4, t);
      return ((startY + (end.y - startY) * settled + sway * Math.sin(Math.PI * t) ** 2) * height).toFixed(1);
    };
    // Quadratic segments through sampled midpoints stay smooth with few points.
    const samples = [0, 0.14, 0.28, 0.42, 0.56, 0.7, 0.85, 1];
    let path = `M${x(0)} ${y(0)}`;
    for (let step = 1; step < samples.length - 1; step += 1) {
      const middle = (samples[step] + samples[step + 1]) / 2;
      path += `Q${x(samples[step])} ${y(samples[step])} ${x(middle)} ${y(middle)}`;
    }
    path += `L${x(1)} ${y(1)}`;
    return { id: index, path, outcome: end.outcome };
  });
}

export interface FutureArtCapabilities {
  reducedMotion: boolean;
  saveData?: boolean;
  hardwareConcurrency?: number;
  deviceMemory?: number;
}

/** Keeps the art still for reduced motion, data saving and small devices. */
export function canAnimateFutures(capabilities: FutureArtCapabilities): boolean {
  const { reducedMotion, saveData, hardwareConcurrency, deviceMemory } = capabilities;
  return !(
    reducedMotion ||
    saveData ||
    (hardwareConcurrency !== undefined && hardwareConcurrency <= 2) ||
    (deviceMemory !== undefined && deviceMemory <= 2)
  );
}
