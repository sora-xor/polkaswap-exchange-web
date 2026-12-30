/** Exploratory, after scoring only. Inspect the first two actual books after
 * each archived Relapse wait to distinguish target changes from stale quotes.
 * Run smart-revisit-access.ts > access.json in the study tree.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { saleAfterWait } from './smart-calibrate-exits';
import type { OpportunityEvent } from './smart-opportunity-rule';
import type { PatienceEvent } from './smart-patience-rule';
import { retryBook } from './smart-relapse-model';
import type { relapseSale } from './smart-relapse-rule';
import { revisitSources } from './smart-revisit-ledger';
import { HOUR, HOURS, panelDigest, units, xor } from './smart-validation-replay';
import { comparisonPanels, smartTenForwardObservation } from './super-smart-compare';

type Quote = OpportunityEvent & { originalTarget?: string; calibration?: ReturnType<typeof relapseSale> };
type Trace = Parameters<typeof saleAfterWait>[0] & {
  panel: 'older' | 'recent';
  phase: number;
  scenario: string;
  arm: string;
  events: Quote[];
  decisions: PatienceEvent[];
};
type Books = Pick<ReturnType<typeof comparisonPanels>['older'], 'timestamps' | 'xorReserves' | 'tokenReserves'>;

/** A positive credit on the next book is insufficient. A new legal signature
 * must clear both the previous target and cost, then survive another hour.
 * No changes to the posted ledger or to any future transaction are made.
 */
export function replacementBook(t: Trace, e: Quote, market: Books, sellRate: bigint) {
  assert(t.scenario === 'delay' || t.scenario === 'delayHalf');
  assert(e.calibration?.wait && e.action === 'wait' && e.side === 'sell' && e.originalTarget);
  const i = market.timestamps.indexOf(e.at);
  assert(i >= 0 && market.timestamps[i + 1] === e.at + HOUR && market.timestamps[i + 2] === e.at + 2 * HOUR);
  assert(e.at + 2 * HOUR < t.startMs + HOURS * HOUR);
  const d = t.scenario === 'delayHalf' ? 2n : 1n;
  const q = {
    x: market.xorReserves[i] / d,
    t: market.tokenReserves[i] / d,
    held: BigInt(e.input),
    basis: BigInt(e.calibration.feeBasis),
    fee: BigInt(e.fee),
    available: BigInt(e.calibration.available),
    target: BigInt(e.originalTarget),
    minimum: BigInt(e.minimum),
    sellRate,
    lagMs: HOUR,
  };
  const book = (j: number) => retryBook(q, market.xorReserves[i + j] / d, market.tokenReserves[i + j] / d);
  assert(book(0).legal && book(0).credit === q.minimum && q.minimum >= q.target && q.minimum > q.basis + q.fee);
  const next = book(1),
    receipt = book(2);
  const qualified = next.legal && next.credit >= q.target && next.credit > q.basis + q.fee;
  const filled = qualified && receipt.credit >= next.credit;
  const attempted = t.events.find((o) => o.at === e.at + HOUR);
  const declined = t.decisions.find((o) => o.at === e.at + HOUR && o.action === 'advance' && !o.admitted);
  if (declined) {
    assert(!attempted && declined.input === e.input && BigInt(declined.minimum) === next.credit);
    assert(declined.target && BigInt(declined.target) > next.credit);
  }
  if (attempted) assert(attempted.side === 'sell' && attempted.action === 'submit');
  const signedWhole = attempted?.input === e.input;
  if (signedWhole) assert(BigInt(attempted.minimum) === next.credit);
  return {
    startUtc: new Date(t.startMs).toISOString(),
    quoteUtc: new Date(e.at).toISOString(),
    hoursLeft: (t.startMs + HOURS * HOUR - e.at) / HOUR,
    targetXor: xor(q.target),
    breakEvenXor: xor(q.basis + q.fee),
    minimumXor: xor(q.minimum),
    wouldFill: next.credit >= q.minimum,
    nextLegal: next.legal,
    nextMinimumXor: xor(next.credit),
    qualified,
    receiptXor: xor(receipt.credit),
    filled,
    netIfFilledXor: filled ? xor(receipt.credit - q.basis - q.fee) : null,
    signedWhole,
    declinedTargetXor: declined?.target ? xor(BigInt(declined.target)) : null,
    actual: saleAfterWait(t, e.at, q.basis, q.held),
  };
}

/** Use only recorded waits from the pinned previous policy. A reprice does
 * not imply that the current engine would actually sign the replacement.
 */
export function revisitAccess() {
  revisitSources();
  const panels = comparisonPanels('smart-ten-forward');
  assert.equal(panelDigest(panels.older), '25d017c90a6998335896b8b2acfa2b40ff790da020edf5168f8ec0895602e9e9');
  assert.equal(panelDigest(panels.recent), '15ab7fd830e7f29d67e2fa70ba7b3305a7686d11933121d7d2d7927db3510dcd');
  const rate = units(smartTenForwardObservation().fees.sellSwapFeePercent);
  const all: Trace[] = JSON.parse(readFileSync('docs/reports/smart-relapse/relapse/fills.json', 'utf8'));
  assert(all.length === 441 && all.every((t) => t.arm === 'relapse'));
  return ['delay', 'delayHalf'].map((scenario) => {
    const rows = all
      .filter((t) => t.scenario === scenario)
      .flatMap((t) =>
        t.events.filter((e) => e.action === 'wait').map((e) => replacementBook(t, e, panels[t.panel], rate))
      );
    const executable = rows.filter((r) => r.filled);
    return {
      scenario,
      waits: rows.length,
      qualified: rows.filter((r) => r.qualified).length,
      executable: executable.length,
      executed: executable.filter((r) => r.signedWhole).length,
      declined: executable.filter((r) => r.declinedTargetXor !== null).length,
      rows,
    };
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  assert.equal(process.argv.length, 2);
  console.log(JSON.stringify(revisitAccess(), null, 2));
}
