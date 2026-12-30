/** Post-score only. Run smart-feecover-idle.ts STUDY > STUDY/idle.json.
 * Hypothetical unsigned openings on the pinned development panels. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { openingCap } from './smart-bid-access';
import { quotedCredit } from './smart-cadence-audit';
import { feecoverSources } from './smart-feecover-ledger';
import { delayedWindow } from './smart-regime-idle';
import { HOUR, HOURS, PRIOR, panelDigest, units } from './smart-validation-replay';
import { sellWindow } from './smart-window-model';
import { comparisonPanels, smartTenForwardObservation } from './super-smart-compare';

type Inputs = Parameters<typeof delayedWindow>;
type Trace = {
  startMs: number;
  phase: number;
  panel: 'older' | 'recent';
  arm: string;
  scenario: string;
  decisions: (Inputs[0] & { at: number; admitted: boolean; action: string })[];
  events: { action: string }[];
};

/** Test a single reviewed size at one-hour inclusion. Perfect timing skips
 * reversals for free. The mechanical alternative pays every failed attempt
 * and signs the first legal whole sale strictly above all settled costs.
 * Remove the first successful sale of each, holding the original expiry. */
export function idleCover(order: Inputs[0], books: Inputs[1], depth: Inputs[2], costs: Inputs[3], cap: bigint) {
  const fee = costs.sellFee,
    buyFee = BigInt(order.fee),
    amount = BigInt(order.input),
    available = units('2') - buyFee;
  assert(books.length >= 4 && books.length <= HOURS && cap >= BigInt(order.minimum) && available >= 2n * fee);
  const first = delayedWindow(order, books, depth, costs);
  const held = quotedCredit('buy', amount, books[1].x, books[1].t, costs.buyRate, 50n);
  const none = { ideal: null, backup: null, early: null, recovered: null };
  if (held > cap) return { status: 'excess' as const, ...none };
  if (first.status !== 'possible') return { status: first.status, ...none };
  // Keep buy books fixed. The next legal signature is strictly after
  // the forced receipt. Both the miss and the successful sale cost a fee.
  const next = delayedWindow(order, [books[0], books[1], ...books.slice(first.receipt + 1)], depth, {
    ...costs,
    sellFee: 2n * fee,
  });
  const backup = next.status === 'possible' ? first.receipt + next.receipt - 1 : null;
  const market = books.map(({ x, t }) => ({
    legal: 19n * held <= t / depth,
    out: quotedCredit('sell', held, x / depth, t / depth, costs.sellRate, 50n),
  }));
  const position = {
    held,
    cost: amount + buyFee,
    fee,
    available,
    sellRate: costs.sellRate,
    remainingMs: books.length * HOUR,
  };
  const normal = sellWindow(market, position, 0, books.length, 0n);
  const early = normal.sign === null ? null : normal.sign + 1;
  let recovered: number | null = null;
  if (normal.sign !== null && normal.sign + 3 < books.length && normal.paid + fee <= available) {
    const remaining = { ...position, cost: position.cost + normal.paid, available: available - normal.paid };
    const retry = sellWindow(market, remaining, normal.sign, books.length, 0n);
    if (retry.sign !== null) recovered = retry.sign + 1;
  }
  assert(early === null || early >= first.receipt);
  assert(backup === null || (backup >= first.receipt + 2 && backup < books.length));
  assert(recovered === null || (backup !== null && early !== null && recovered >= early + 2 && recovered >= backup));
  return { status: first.status, ideal: first.receipt, backup, early, recovered };
}

type Observation = ReturnType<typeof idleCover> & { at: number };
type Grant = { startMs: number; phase: number; quotes: Observation[] };

/** Count each idle approval once per stage. Show repeated opening hours,
 * and separately the outcome of relying only on the first proposal. */
export function gradeIdleCover(grants: readonly Grant[]) {
  const quotes = grants.flatMap((g) => g.quotes);
  const stage = (k: 'ideal' | 'backup' | 'early' | 'recovered') => {
    const possible = quotes.filter((q) => q[k] !== null);
    return {
      starts: grants.filter((g) => g.quotes.some((q) => q[k] !== null)).length,
      first: grants.filter((g) => g.quotes.length && g.quotes[0][k] !== null).length,
      quotes: possible.length,
      hours: new Set(possible.map((q) => q.at)).size,
      saleHours: new Set(possible.map((q) => q.at + q[k]! * HOUR)).size,
    };
  };
  return {
    idle: grants.length,
    reviewed: grants.filter((g) => g.quotes.length).length,
    quotes: quotes.length,
    hours: new Set(quotes.map((q) => q.at)).size,
    filled: grants.filter((g) => g.quotes.some((q) => q.status !== 'stale' && q.status !== 'excess')).length,
    ideal: stage('ideal'),
    backup: stage('backup'),
    early: stage('early'),
    recovered: stage('recovered'),
  };
}

/** Only inspect grants that submitted no orders. This calculation cannot
 * alter entry eligibility, sizing, the sale policy or validation metrics. */
export function feecoverIdle(root: string) {
  const sources = feecoverSources();
  assert.deepEqual(JSON.parse(readFileSync(join(root, 'feecover/summary.json'), 'utf8')).files, sources);
  const panels = comparisonPanels('smart-ten-forward');
  assert.equal(panelDigest(panels.older), '25d017c90a6998335896b8b2acfa2b40ff790da020edf5168f8ec0895602e9e9');
  assert.equal(panelDigest(panels.recent), '15ab7fd830e7f29d67e2fa70ba7b3305a7686d11933121d7d2d7927db3510dcd');
  assert.equal(panels.recent.timestamps.at(-1), Date.UTC(2026, 11, 16, 6));
  const rates = smartTenForwardObservation().fees;
  const costs = {
    buyRate: units(rates.swapFeePercent),
    sellRate: units(rates.sellSwapFeePercent),
    sellFee: units(rates.sellNetworkFeeXor),
  };
  const traces: Trace[] = JSON.parse(readFileSync(join(root, 'feecover/fills.json'), 'utf8'));
  assert(traces.length === 441 && traces.every((t) => t.arm === 'feecover'));
  return ['delay', 'delayHalf'].map((scenario) => {
    const accepted = traces.filter((t) => t.scenario === scenario);
    assert.equal(accepted.length, 117);
    const grants = accepted
      .filter((t) => !t.events.length)
      .map((t) => {
        const m = panels[t.panel],
          start = m.timestamps.indexOf(t.startMs);
        assert(start >= PRIOR && start + HOURS <= m.timestamps.length);
        const books = Array.from({ length: HOURS }, (_, i) => ({
          x: m.xorReserves[start + i],
          t: m.tokenReserves[start + i],
        }));
        const quotes = t.decisions
          .filter((d) => d.action === 'opening')
          .map((d) => {
            const offset = (d.at - t.startMs) / HOUR;
            assert(
              !d.admitted &&
                Number.isInteger(offset) &&
                offset >= 0 &&
                offset < HOURS - 3 &&
                m.timestamps[start + offset] === d.at
            );
            assert.equal(BigInt(d.fee), units(rates.networkFeeXor));
            return {
              at: d.at,
              ...idleCover(
                d,
                books.slice(offset),
                scenario === 'delay' ? 1n : 2n,
                costs,
                openingCap(m.closeUnits[start])
              ),
            };
          });
        assert(quotes.every((q, i) => !i || q.at > quotes[i - 1].at));
        return { startMs: t.startMs, phase: t.phase, quotes };
      });
    return { scenario, daily: gradeIdleCover(grants), primary: gradeIdleCover(grants.filter((g) => !g.phase)), grants };
  });
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  assert.equal(process.argv.length, 3);
  console.log(JSON.stringify(feecoverIdle(process.argv[2]), null, 2));
}
