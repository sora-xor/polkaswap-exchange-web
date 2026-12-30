/**
 * Offline replay clock. Call cohortTime with the absolute signal close in UTC
 * milliseconds before pricing an order. Both arms reuse the same delay and tie
 * priority regardless of which orders other wallets sign.
 */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';

const HOUR = 3_600_000;
const WORDS = 2 ** 32;
const fixed = { prompt: 0, hour: HOUR, q15: HOUR / 4, q30: HOUR / 2, q45: (3 * HOUR) / 4 } as const;
const delays = {
  normal: [12, 30, 60, 90],
  slow: [180, 300, 600, 900],
  stress: [900, 1800, 2700, 3600],
} as const;
export type Profile = keyof typeof fixed | 'normal' | 'slow' | 'mixed';
export type Arm = 'sync' | 'spread';

/** Validate the absolute signal time before assigning a wallet or a shared regime. */
function checkClock(seed: number, close: number) {
  assert(Number.isSafeInteger(seed) && seed >= 0 && seed <= 65535, 'Invalid cohort seed');
  assert(Number.isSafeInteger(close) && close > 0 && close % HOUR === 0, 'Expected a positive hourly close');
}

/** Stateless simulation draws. Discard a partial final bucket for non-power-of-two ranges. */
function draw(key: string, range: number) {
  const limit = WORDS - (WORDS % range);
  for (let counter = 0; ; counter++) {
    const word = createHash('sha256').update(`cohort-v1/${key}/${counter}`).digest().readUInt32BE(0);
    if (word < limit) return word % range;
  }
}

/** Shared six-hour UTC epoch. A mixed run assigns normal, slow and stress with weights 7:2:1. */
export function cohortRegime(seed: number, close: number): keyof typeof delays {
  checkClock(seed, close);
  const epoch = Math.floor(close / (6 * HOUR));
  const bucket = draw(`epoch/${seed}/${epoch}`, 10);
  return bucket < 7 ? 'normal' : bucket < 9 ? 'slow' : 'stress';
}

/** Return the quote offset from the close, delay from signing, and independent unsigned tie priority. */
export function cohortTime(profile: Profile, arm: Arm, seed: number, wallet: number, close: number) {
  checkClock(seed, close);
  assert(Number.isSafeInteger(wallet) && wallet >= 0 && wallet < 10, 'Invalid cohort wallet');
  assert(arm === 'sync' || arm === 'spread', 'Invalid cohort arm');
  const key = `${seed}/${wallet}/${close}`;
  let delayMs: number;
  if (profile === 'normal' || profile === 'slow' || profile === 'mixed') {
    const regime = profile === 'mixed' ? cohortRegime(seed, close) : profile;
    delayMs = delays[regime][draw(`delay/${key}`, 4)] * 1000;
  } else {
    assert(typeof profile === 'string' && Object.hasOwn(fixed, profile), 'Invalid cohort profile');
    delayMs = fixed[profile];
  }
  const offsetMs = arm === 'sync' ? 0 : draw(`offset/${key}`, 900) * 1000;
  return { offsetMs, delayMs, priority: draw(`priority/${key}`, WORDS) };
}
