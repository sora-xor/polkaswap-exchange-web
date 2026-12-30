/** Synthetic retry, denominated entirely in integer codec units. */
import { forecastMs } from '../../../../../scripts/bots/smart-continuation-rule';
import { HOUR } from '../../../../../scripts/bots/smart-passage-model';
import type { LotTerms, Projection } from '../../../../../scripts/bots/smart-retarget-model';

export const at = 1000 * HOUR,
  left = 8 * HOUR;
export const flat = Array<bigint>(168).fill(100n);
export const trend = [...flat.slice(1), 105n];
const history = { lastMs: HOUR, totalMs: 2 * HOUR, count: 2, at: at - HOUR };
export const lot: LotTerms = {
  openedAt: at - 42 * HOUR,
  principal: 954n,
  buyFee: 10n,
  maximum: 2862n,
  first: true,
  gain: 0n,
  purchaseDelay: HOUR,
  history,
  ordinaryBps: 500n,
  scheduled: 984n,
};
export const q = {
  x: 100000n,
  t: 100000n,
  held: 1000n,
  minimum: 985n,
  target: 984n,
  sellRate: 0n,
  basis: 974n,
  fee: 10n,
  available: 20n,
  lagMs: forecastMs(history, at),
};

/** Omitted books cannot support a signature. The final book may still settle an existing order. */
export function branch(prices: bigint[], unavailable: number[] = [], closes = flat): Projection {
  return {
    book: (h) => ({ t: q.t, credit: prices[h] ?? 0n, legal: h < prices.length && !unavailable.includes(h) }),
    closes: (h) => (h ? closes : flat),
  };
}
