// @vitest-environment node
/** Independent whole-lot simulation over seeded synthetic histories. No market or account fixtures. */
import assert from 'node:assert/strict';
import { it } from 'vitest';
import { bidPlan } from '../../../../scripts/bots/smart-bid-model';
import type { RecoveryTerms } from '../../../../scripts/bots/smart-recovery-model';

const hour = 3_600_000;
const rate = 10n ** 20n;
const unit = 10n ** 18n;
const principal = unit + 71n;
const costs = {
  buyFee: unit / 13n + 1n,
  sellFee: unit / 17n + 3n,
  buyRate: rate / 167n,
  sellRate: rate / 173n,
  slip: rate / 200n,
};
const current = { x: 63n * unit + 37n, t: 401n * unit + 9n };
const effective = (principal * (rate - costs.buyRate)) / rate;
const lot = (((effective * current.t) / (current.x + effective)) * 9950n) / 10000n;
type Book = { x: bigint; t: bigint };

/** Repeat some quotes to exercise ties, and place sale reserves one base unit either side of impact limits. */
function history(seed: bigint) {
  const draw = () => {
    seed = (seed * 48271n) % 2147483647n;
    return seed;
  };
  const books: Book[] = [];
  const edge = [19n * lot - 1n, 19n * lot, 38n * lot - 1n, 38n * lot];
  for (let i = 0; i < 500; i++) {
    const t = edge[i % 13] ?? (20n + (draw() % 57n)) * lot + draw();
    const x = ((t + lot) * principal * (800n + (draw() % 950n))) / (lot * 1000n) + draw();
    // Three identical prices periodically ensure that the latest quiet state has enough matches.
    books.push(i % 11 === 1 || i % 11 === 2 ? books[i - 1] : { x, t });
  }
  return [...books, current, current, current];
}

/** Settle a signed order one hour after submission. On failure the next observation starts a new confirmation.
 * Trace each successful sale back to its first consecutive eligible signing hour across all windows.
 */
function simulate(books: Book[], terms: RecoveryTerms, depth: bigint) {
  const { buyFee, sellFee, sellRate } = terms.costs;
  const quote = books.slice(0, -1).map(({ x, t }) => {
    const reserve = t / depth;
    const gross = (lot * (x / depth)) / (reserve + lot);
    const out = (((gross * (rate - sellRate)) / rate) * 9950n) / 10000n;
    return { out, legal: 10000n * lot <= 500n * (lot + reserve) };
  });
  const horizon = Math.floor(terms.remainingMs / hour);
  const groups = new Map<number, bigint>();
  let paths = 0,
    sold = 0,
    failures = 0,
    retriesSold = 0,
    retriesFailed = 0,
    cash = 0n;
  for (let start = 0; start + horizon <= quote.length; start++) {
    paths++;
    let paid = buyFee,
      proceeds = 0n;
    let previous: bigint | undefined;
    let pending: bigint | undefined;
    for (let i = start + 2; i < start + horizon; i++) {
      const { out, legal } = quote[i];
      if (pending !== undefined) {
        paid += sellFee;
        if (out >= pending) {
          sold++;
          if (paid > buyFee + sellFee) retriesSold++;
          proceeds = out;
          let first = i - 1;
          while (first > 0 && quote[first - 1].legal && quote[first - 1].out > principal + buyFee + sellFee) first--;
          groups.set(first, (groups.get(first) ?? 0n) + proceeds - principal - paid);
          break;
        }
        failures++;
        if (paid > buyFee + sellFee) retriesFailed++;
        previous = undefined;
        pending = undefined;
        continue;
      }
      if (paid + sellFee > terms.available) break;
      if (!legal || out <= principal + paid + sellFee) {
        previous = undefined;
        continue;
      }
      if (paid === buyFee || (previous !== undefined && out >= previous)) pending = out;
      previous = out;
    }
    cash += proceeds - principal - paid;
  }
  const best = [...groups.values()].reduce((largest, value) => (value > largest ? value : largest), 0n);
  return {
    retriesSold,
    retriesFailed,
    summary: { paths, sold, failures, episodes: groups.size, cash: String(cash), trimmed: String(cash - best) },
  };
}

/** Compare both depths before the model combines conditional recovery with access probabilities. */
function compare(books: Book[], remainingMs: number, available: bigint) {
  const terms: RecoveryTerms = {
    ...current,
    costs,
    available,
    remainingMs,
    opening: true,
    ceiling: principal,
    maximum: 2n * principal,
    lotCap: 2n * lot,
    gain: 0n,
    limitBps: 500n,
  };
  const plan = bidPlan(
    principal,
    lot,
    books.map((b) => b.x),
    books.map((b) => b.t),
    terms,
    hour,
    hour / 3
  );
  assert.equal(plan.status, 'estimated');
  return ([1n, 2n] as const).map((depth) => {
    const { paths, sold, failures, episodes, cash, trimmed } = depth === 1n ? plan.full : plan.half;
    const expected = simulate(books, terms, depth);
    assert.deepEqual({ paths, sold, failures, episodes, cash, trimmed }, expected.summary);
    return expected;
  });
}

it('matches hourly receipts, failed retries, censored debits and episode trimming on 36 high-precision histories at both depths', () => {
  for (const seed of [23n, 953n, 20261219n]) {
    let offset = 0n;
    for (const remainingMs of [24 * hour + 1, 48 * hour - 1, 168 * hour, 336 * hour]) {
      for (const budget of [costs.sellFee, 2n * costs.sellFee - 1n, 6n * costs.sellFee]) {
        const results = compare(history(seed + offset++), remainingMs, costs.buyFee + budget);
        for (const { summary, retriesSold, retriesFailed } of results) {
          assert(summary.failures > 0 && summary.sold > summary.episodes && summary.episodes > 1);
          if (budget < 2n * costs.sellFee) {
            assert.equal(retriesSold + retriesFailed, 0);
            assert(summary.sold < summary.paths);
          } else assert(retriesSold > 0 && retriesFailed > 0);
        }
      }
    }
  }
});

it('removes all gains from one shared rally, even when the last signature settles beyond the legal impact boundary', () => {
  const books = Array<Book>(503).fill(current);
  for (let i = 200; i <= 203; i++) books[i] = { x: 100n * principal, t: 38n * lot };
  books[204] = { x: 110n * principal, t: 19n * lot - 1n };
  for (const { summary } of compare(books, 25 * hour, costs.buyFee + costs.sellFee)) {
    assert.equal(summary.episodes, 1);
    // Starts 177 through 201 can settle the first eligible sale during this rally.
    assert.equal(summary.sold, 25);
    assert.equal(summary.failures, 0);
    assert.equal(BigInt(summary.trimmed), -BigInt(summary.paths - summary.sold) * (principal + costs.buyFee));
  }
});
