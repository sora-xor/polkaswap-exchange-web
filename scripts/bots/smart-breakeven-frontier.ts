/** Price moves available within a session, compared with break-even costs. Prices are floats because they
 * only describe the market. Whether a lot pays is always decided on integer receipts. */
import assert from 'node:assert/strict';
import { CAPITAL } from './smart-validation-replay';
import { pairBest, type Cell } from './smart-breakeven-bound';
import { buyOut, lotNet, saleFactor, type Costs, type Pool } from './smart-breakeven-model';

/** DAI per XOR at each observation. */
export const spots = (books: readonly Pool[]) => books.map(({ x, t }) => Number((t * 10n ** 15n) / x) / 1e15);

/** Largest fall and rise of the price between two observations at most `horizon` steps apart. */
export function extremes(prices: readonly number[], horizon: number) {
  assert(Number.isSafeInteger(horizon) && horizon > 0);
  let drop = 0,
    rise = 0;
  for (let i = 0; i < prices.length; i++)
    for (let j = i + 1; j < prices.length && j <= i + horizon; j++) {
      drop = Math.max(drop, 1 - prices[j] / prices[i]);
      rise = Math.max(rise, prices[j] / prices[i] - 1);
    }
  return { drop, rise };
}

/** Disjoint blocks of `horizon` observations from the launch. A trailing partial block is dropped. */
export function blocks<T>(rows: readonly T[], horizon: number) {
  assert(Number.isSafeInteger(horizon) && horizon > 1);
  return Array.from({ length: Math.floor(rows.length / horizon) }, (_, i) =>
    rows.slice(i * horizon, (i + 1) * horizon)
  );
}

/** Whether perfect timing inside a block could cover a fixed lot and n charges, with both impact limits. */
export function blockPays(books: readonly Pool[], q: bigint, charges: number, costs: Costs, fee: bigint) {
  return books.some((buy, i) => {
    if (19n * ((q * 994n) / 1000n) > buy.x) return false;
    const held = buyOut(buy, q, costs.haircut);
    return books
      .slice(i + 1)
      .some((sale) => 19n * held <= sale.t / saleFactor(costs.depth) && lotNet(q, buy, sale, costs, charges, fee) > 0n);
  });
}

/** The same test when the lot may take any legal size of a cell. */
export function blockViable(books: readonly Pool[], cell: Cell) {
  assert.equal(cell.delay, 0);
  return books.some((buy, i) =>
    books.slice(i + 1).some((sale, k) => {
      if (sale.t * buy.x >= buy.t * sale.x) return false;
      const r = pairBest(books, i, i + 1 + k, CAPITAL, cell, 'receipts');
      return !!r && r.net > 0n;
    })
  );
}

/** Total rises and falls of ln P over fixed steps, and the net change. */
export function variation(prices: readonly number[], step: number) {
  assert(Number.isSafeInteger(step) && step > 0);
  let up = 0,
    down = 0;
  for (let i = step; i < prices.length; i += step) {
    const move = Math.log(prices[i] / prices[i - step]);
    if (move > 0) up += move;
    else down -= move;
  }
  return { up, down, net: up - down };
}

/** Quantile by linear interpolation between order statistics. */
export function quantile(values: readonly number[], p: number) {
  assert(values.length > 0 && p >= 0 && p <= 1);
  const sorted = values.slice().sort((a, b) => a - b);
  const at = p * (sorted.length - 1),
    lo = Math.floor(at);
  return sorted[lo] + (at - lo) * (sorted[Math.min(lo + 1, sorted.length - 1)] - sorted[lo]);
}

/** Number of consecutive observations around `index` with the same reserves. */
export function runLength(books: readonly Pool[], index: number) {
  const { x, t } = books[index];
  const same = (b: Pool | undefined) => b?.x === x && b?.t === t;
  let n = 1;
  for (let i = index - 1; same(books[i]); i--) n++;
  for (let i = index + 1; same(books[i]); i++) n++;
  return n;
}
