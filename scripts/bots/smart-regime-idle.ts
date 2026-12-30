/**
 * Post-score diagnostic only. Which recorded, unsigned opening quotes could have
 * settled and reached a profitable delayed whole-lot exit at least once? This
 * explicitly uses later development books. Never import this file into a policy.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { quotedCredit } from './smart-cadence-audit';
import { HOUR, HOURS, panelDigest, units } from './smart-validation-replay';
import { comparisonPanels, smartTenForwardObservation } from './super-smart-compare';

type Order = { input: string; minimum: string; fee: string };
type Book = { x: bigint; t: bigint };
type Costs = { buyRate: bigint; sellRate: bigint; sellFee: bigint };
type Trace = {
  startMs: number;
  phase: number;
  arm: string;
  panel: 'older' | 'recent';
  scenario: string;
  events: { action: string }[];
  decisions: (Order & { action: string; at: number; admitted: boolean; staleVeto?: boolean; matchedEntry?: boolean })[];
};

/** Ideal timing conditional on this exact quoted bid. Require a legal profitable
 * sale at signing, then a receipt no worse than signed. Skip failed opportunities
 * for free, giving an optimistic bound for one full sale on the recorded books.
 */
export function delayedWindow(order: Order, books: readonly Book[], depth: 1n | 2n, costs: Costs) {
  const q = BigInt(order.input),
    signed = BigInt(order.minimum),
    fee = BigInt(order.fee);
  assert(
    q > 0n && signed > 0n && fee > 0n && costs.sellFee > 0n && books.length >= 2 && (depth === 1n || depth === 2n)
  );
  const buy = ({ x, t }: Book) => quotedCredit('buy', q, x, t, costs.buyRate, 50n);
  assert.equal(buy(books[0]), signed, 'Unmatched opening price');
  const held = buy(books[1]);
  if (held < signed) return { status: 'stale' } as const;
  const hurdle = q + fee + costs.sellFee;
  const sale = ({ x, t }: Book) => quotedCredit('sell', held, x / depth, t / depth, costs.sellRate, 50n);
  let crossed = false;
  for (let j = 2; j + 1 < books.length; j++) {
    if (19n * held > books[j].t / depth) continue;
    const minimum = sale(books[j]);
    if (minimum <= hurdle) continue;
    crossed = true;
    if (sale(books[j + 1]) >= minimum) return { status: 'possible', receipt: j + 1 } as const;
  }
  return { status: crossed ? 'reversed' : 'belowCost' } as const;
}

/** Classify each idle approval once. Multiple grants sharing one bid hour
 * do not provide independent evidence. The traces record at most one size
 * per decision and exclude quotes rejected before the offer stage.
 */
export function idleWindows() {
  const panels = comparisonPanels('smart-ten-forward');
  assert.equal(panelDigest(panels.older), '25d017c90a6998335896b8b2acfa2b40ff790da020edf5168f8ec0895602e9e9');
  assert.equal(panelDigest(panels.recent), '15ab7fd830e7f29d67e2fa70ba7b3305a7686d11933121d7d2d7927db3510dcd');
  const rates = smartTenForwardObservation().fees;
  const costs = {
    buyRate: units(rates.swapFeePercent),
    sellRate: units(rates.sellSwapFeePercent),
    sellFee: units(rates.sellNetworkFeeXor),
  };
  const traces: Trace[] = JSON.parse(readFileSync('docs/reports/smart-regime/fills.json', 'utf8'));
  return ['delay', 'delayHalf'].flatMap((scenario) =>
    [false, true].map((daily) => {
      const rows = traces.filter(
        (t) => t.scenario === scenario && (daily || !t.phase) && !t.events.some((o) => o.action === 'submit')
      );
      const quotes = new Set<number>(),
        possible = new Set<number>(),
        receipts = new Set<number>();
      const statuses = { absent: 0, stale: 0, belowCost: 0, reversed: 0, possible: 0 };
      let recorded = 0,
        staleVetoes = 0,
        matchedEntries = 0;
      for (const t of rows) {
        const m = panels[t.panel],
          index = m.timestamps.indexOf(t.startMs);
        assert(t.arm === 'regime' && index >= 0 && index + HOURS <= m.timestamps.length);
        const books = Array.from({ length: HOURS }, (_, i) => ({
          x: m.xorReserves[index + i],
          t: m.tokenReserves[index + i],
        }));
        const paths = t.decisions
          .filter((o) => o.action === 'opening')
          .map((o) => {
            const at = (o.at - t.startMs) / HOUR;
            assert(
              !o.admitted && Number.isInteger(at) && at >= 0 && at < HOURS - 1 && m.timestamps[index + at] === o.at
            );
            assert.equal(BigInt(o.fee), units(rates.networkFeeXor));
            const path = delayedWindow(o, books.slice(at), scenario === 'delay' ? 1n : 2n, costs);
            recorded++;
            staleVetoes += Number(!!o.staleVeto);
            matchedEntries += Number(!!o.matchedEntry);
            quotes.add(o.at);
            if (path.status === 'possible') {
              possible.add(o.at);
              receipts.add(o.at + path.receipt * HOUR);
            }
            return path.status;
          });
        const best = (['possible', 'reversed', 'belowCost', 'stale'] as const).find((s) => paths.includes(s));
        statuses[best ?? 'absent']++;
      }
      return {
        scenario,
        daily,
        idle: rows.length,
        statuses,
        recorded,
        matchedEntries,
        staleVetoes,
        uniqueBidHours: quotes.size,
        possibleBidHours: possible.size,
        uniqueFirstExitHours: receipts.size,
      };
    })
  );
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  assert.equal(process.argv.length, 2);
  process.stdout.write(JSON.stringify(idleWindows(), null, 2) + '\n');
}
