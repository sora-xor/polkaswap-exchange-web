import { describe, expect, it } from 'vitest';
import { affordableForecast, feeLimit } from '../../../../scripts/bots/smart-affordable-model';
import { relativeForecast } from '../../../../scripts/bots/smart-execution-research';
import { levelCeiling, relativeCeiling, simulatedCeiling } from '../../../../scripts/bots/smart-fillprice-economics';
import { CAPITAL, isolatedLot, requiredGain } from '../../../../scripts/bots/smart-fillprice-labels';
import { purchaseMinimum, shifted, type Paths, type Pool } from '../../../../scripts/bots/smart-fillprice-model';
import { generator } from '../../../../scripts/bots/smart-fillprice-stats';
import { HOUR } from '../../../../scripts/bots/smart-validation-replay';

const UNIT = 10n ** 18n;
const QUOTE: Pool = { x: 86n * UNIT, t: 424n * UNIT };
/** Launch before a rise, as in the archived offers. A dual win must beat this value. */
const LAUNCH = shifted(QUOTE, -0.35);
const gross = 1100000000000000000n;
const offer = { gross, held: purchaseMinimum(QUOTE, gross), available: 2n * UNIT };

/** Random swap paths, one row per path starting at zero. */
function paths(count: number, hours: number, label: string): Paths {
  const random = generator(label);
  const moves = new Float64Array(count * (hours + 1));
  for (let p = 0; p < count; p++)
    for (let h = 1; h <= hours; h++) {
      const at = p * (hours + 1) + h;
      moves[at] = moves[at - 1] + (random() < 0.5 ? 0 : (random() - 0.5) * 0.4);
    }
  return { moves, count, hours };
}

function past(label: string, drift = 0) {
  const random = generator(label);
  let z = drift;
  return Array.from({ length: 502 }, (): Pool => {
    if (random() < 0.5) z += drift ? 0.2 * (drift - z) + (random() - 0.5) * 0.15 : (random() - 0.5) * 0.3;
    return shifted(QUOTE, z);
  });
}

describe('fillprice fee ceilings', () => {
  it('prices simulated paths like the integer replay of the same books', () => {
    const hours = 40,
      set = paths(120, hours, 'ceiling');
    for (const depth of [50, 100] as const) {
      const result = simulatedCeiling(offer, QUOTE, LAUNCH, set, depth);
      // Rebuild every path as pools and hold the guaranteed minimum after a fill.
      const outcomes = Array.from({ length: set.count }, (_, p) => {
        const books = Array.from(set.moves.slice(p * (hours + 1), (p + 1) * (hours + 1)), (m) => shifted(QUOTE, m));
        if (books[1].x > QUOTE.x) return { filled: false, proceeds: 0n, paid: 1, minimum: null };
        // A flat inclusion book makes the replay receive exactly the minimum.
        const lot = isolatedLot(offer, [QUOTE, QUOTE, ...books.slice(2)], depth, 'hour', false);
        return {
          filled: true,
          proceeds: lot.proceeds,
          paid: lot.paid,
          minimum: lot.sold ? requiredGain(LAUNCH, books[hours]) : null,
        };
      });
      const base = feeLimit(outcomes, offer.available, false),
        retry = feeLimit(outcomes, offer.available, true);
      expect(result.wins).toBe(base.wins / 120);
      expect(result.buffered).toBe(retry.wins / 120);
      expect(result.base === null ? null : String(result.base)).toBe(base.cap);
      expect(result.retry === null ? null : String(result.retry)).toBe(retry.cap);
      expect(result.wins).toBeGreaterThan(0.05);
      expect(result.paths).toBe(120);
    }
  });

  it('reproduces the archived relative transplant', () => {
    const books = past('relative');
    const hours = 60;
    const old = relativeForecast(
      { ...QUOTE, ...offer, capitalX: LAUNCH.x, capitalT: LAUNCH.t, cash: CAPITAL, timeLeftMs: hours * HOUR },
      books.map((b) => b.x),
      books.map((b) => b.t)
    );
    const full = relativeCeiling(offer, QUOTE, LAUNCH, books, hours, 100),
      half = relativeCeiling(offer, QUOTE, LAUNCH, books, hours, 50);
    expect(full.paths).toBe(old.full.paths);
    expect(full.wins * full.paths).toBeCloseTo(old.full.wins, 9);
    expect(half.wins * half.paths).toBeCloseTo(old.half.wins, 9);
    expect(full.cash).toBe(BigInt(old.full.cash) / BigInt(old.full.paths));
    expect(old.full.wins).toBeGreaterThan(20);
  });

  it('rebuilds the archived absolute-level ceiling and its instant-settlement twin', () => {
    let positive = 0,
      better = 0;
    for (let k = 0; k < 12; k++) {
      // Earlier levels were lower, which the level model reads as room to gain.
      const books = past(`level/${k}`, -0.35);
      const hours = 60 + 20 * k;
      const old = affordableForecast(
        { capitalX: LAUNCH.x, capitalT: LAUNCH.t, cash: CAPITAL, ...offer, timeLeftMs: hours * HOUR },
        [...books.map((b) => b.x), QUOTE.x],
        [...books.map((b) => b.t), QUOTE.t]
      );
      if (old.reason === 'expiry') throw new Error('Unexpected expiry');
      for (const [depth, archived] of [
        [100, old.full],
        [50, old.half],
      ] as const) {
        const hour = levelCeiling(offer, LAUNCH, books, hours, depth, 'hour');
        expect(hour.base === null ? null : String(hour.base)).toBe(archived.base.cap);
        expect(hour.retry === null ? null : String(hour.retry)).toBe(archived.retry.cap);
        expect(hour.wins * hour.paths).toBeCloseTo(archived.base.wins, 9);
        const instant = levelCeiling(offer, LAUNCH, books, hours, depth, 'prompt');
        expect(instant.paths).toBe(hour.paths);
        positive += Number(hour.retry !== null);
        better += Number(instant.wins >= hour.wins);
      }
    }
    expect(positive).toBeGreaterThan(3);
    expect(better).toBeGreaterThan(18);
  });

  it('has no positive ceiling when the price never moves', () => {
    const flat = { moves: new Float64Array(50 * 11), count: 50, hours: 10 };
    const result = simulatedCeiling(offer, QUOTE, QUOTE, flat, 50);
    expect(result).toMatchObject({ base: null, retry: null, wins: 0, buffered: 0 });
    // The whole principal and the purchase charge are lost while the lot stays open.
    expect(result.cash).toBe(-gross - 100020612589707326n);
  });
});
