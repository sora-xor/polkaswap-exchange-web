/** Test exact proposal sizing independently of any archive. */
import { describe, expect, it } from 'vitest';
import {
  capacityOrder,
  capacityRate,
  delayedRetryMinimum,
  type CapacityEvent,
  type CapacityInput,
} from '../../../../scripts/bots/smart-capacity-rule';
import { requiredInvariant, minimumInventory } from '../../../../scripts/bots/smart-execution-capacity';

const u = 10n ** 18n;
const hour = 3600000;
const book: CapacityInput = {
  reference: {
    price36: u * u,
    bufferPercent: 10n,
    regime: { delayBps: 500n, tailBps: 500n, trendBps: 0n },
    budget: { cash: 10n * u, peak: 10n * u, costBps: 220n, limitBps: 400n, impactBps: 350n },
  },
  base: 2n * u,
  x: u * 1000n,
  t: u * 1000n,
  preferred: (118n * u) / 100n,
  opening: true,
  costs: { buyFee: u / 10n, sellFee: u / 10n, buyRate: (6n * u) / 10n, sellRate: (6n * u) / 10n + 18n, slip: u / 2n },
  remainingMs: 336 * hour,
  lagMs: 0,
  closes: Array<bigint>(168).fill(4n * u * u),
  availableFees: 2n * u,
};

/** Return the sole proposal emitted for this synthetic book. */
function decision(change: Partial<CapacityInput> = {}) {
  const events: CapacityEvent[] = [];
  const q = capacityOrder({ ...book, ...change }, 123, (event) => events.push(event));
  expect(events).toHaveLength(1);
  expect(events[0]).toMatchObject({ at: 123, principal: String(q) });
  return [events[0].reason, q];
}

describe('Smart liquidity and retry sizing', () => {
  it('preserves the last fractional sale charge and refuses lossy conversion', () => {
    expect(capacityRate({ numerator: 600000000000000018n, denominator: 100n * u })).toBe(book.costs.sellRate);
    expect(capacityRate({ numerator: 1n, denominator: 200n })).toBe(book.costs.slip);
    for (const denominator of [0n, 1n, 3n]) expect(() => capacityRate({ numerator: 1n, denominator })).toThrow();
  });
  it('charges a lag provision only after a receipt and saturates at one sale fee', () => {
    expect(decision()).toEqual(['unchanged', book.preferred]);
    expect(decision({ lagMs: hour / 2 })).toEqual(['resize', (113n * u) / 100n]);
    expect(decision({ lagMs: hour })).toEqual(['resize', (108n * u) / 100n]);
    expect(decision({ lagMs: hour * 2 })).toEqual(decision({ lagMs: hour }));
    expect(decision({ lagMs: hour, preferred: (105n * u) / 100n })).toEqual(['unchanged', (105n * u) / 100n]);
    expect(() => decision({ lagMs: -1 })).toThrow();
  });
  it('rounds down to the current grid and lets the severe-depth reserve bind', () => {
    const x = 40n * u;
    const change = { x, t: x };
    expect(decision(change)).toEqual(['resize', 1113671875000000000n]);
    const reference = { ...book.reference, regime: { tailBps: 1600n, delayBps: 500n, trendBps: 0n } };
    expect(decision({ ...change, reference })).toEqual(['resize', (89n * book.base) / 160n]);
    expect(decision({ ...change, opening: false })).toEqual(['capacity', 0n]);
    expect(decision({ saleProduct: 400n * u * u })).toEqual(['unchanged', book.preferred]);
    expect(decision({ saleProduct: 400n * u * u, opening: false })).toEqual(['capacity', 0n]);
    expect(decision({ saleProduct: 0n })).toEqual(['capacity', 0n]);
  });
  it('tests capacity against the full quote even when the signed inventory would fit', () => {
    const q = book.preferred,
      step = book.base / 25600n;
    const net = (q * (100n * u - book.costs.buyRate)) / (100n * u);
    const held = (net * book.t) / (book.x + net);
    const signed = minimumInventory(q, { ...book, remainingBps: 5000n, retry: true });
    const need = requiredInvariant(q, held, 1, true, book.costs);
    expect(requiredInvariant(q, signed, 1, true, book.costs)).toBeLessThan(need);
    expect(decision({ opening: false, saleProduct: need })).toEqual(['unchanged', q]);
    expect(decision({ opening: false, saleProduct: need - 1n })).toEqual(['resize', q - step]);
  });
  it('requires a positive recovery net of signed slippage, pool charges and paid retries', () => {
    const closes = Array<bigint>(168).fill(u * u);
    expect(decision({ closes })).toEqual(['price', 0n]);
    closes[0] = (125n * u * u) / 100n;
    expect(decision({ closes })).toEqual(['unchanged', book.preferred]);
    expect(decision({ closes, lagMs: hour })).toEqual(['price', 0n]);
    expect(decision({ closes: closes.slice(1) })).toEqual(['unfunded', 0n]);
  });
  it('cannot finance a purchase by spending the last sale or retry opportunity', () => {
    const needed = book.costs.buyFee + 2n * book.costs.sellFee;
    expect(decision({ availableFees: needed - 1n })).toEqual(['unfunded', 0n]);
    expect(decision({ remainingMs: 2 * hour })).toEqual(['unfunded', 0n]);
    expect(decision({ availableFees: needed, remainingMs: 3 * hour })).toEqual(['unchanged', book.preferred]);
    expect(decision({ preferred: u - 1n })).toEqual(['capacity', 0n]);
    expect(decision({ costs: { ...book.costs, buyFee: (14n * u) / 100n } })).toEqual(['capacity', 0n]);
  });
  it('releases only the premium on delayed whole retries, preserving the separate failed-fee debit', () => {
    expect(delayedRetryMinimum(150n, 110n, 10n, 10n, 0)).toBe(150n);
    expect(delayedRetryMinimum(150n, 110n, 10n, 0n, hour)).toBe(150n);
    expect(delayedRetryMinimum(150n, 110n, 10n, 20n, hour) + 20n).toBe(141n);
    expect(delayedRetryMinimum(109n, 110n, 10n, 10n, hour)).toBe(109n);
    expect(() => delayedRetryMinimum(150n, 110n, 10n, -1n, hour)).toThrow();
  });
});
