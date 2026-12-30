/**
 * Post-score only. Reprice independent one-hour sales on the two frozen development panels.
 * Never import this module into a decision. The next reserve pair is used to diagnose missed exits.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { quotedCredit } from './smart-cadence-audit';
import type { saleEpisodes } from './smart-retry-audit';
import { HOUR, HOURS, panelDigest, units } from './smart-validation-replay';
import { comparisonPanels, smartTenForwardObservation } from './super-smart-compare';

type Trace = Parameters<typeof saleEpisodes>[0] & {
  decisions: { at: number; projection?: { action: string; failures: number }; minimum: string }[];
};
type Tick = { out: bigint; legal: boolean };

/** Partition actual time exposed. A trial can sign strictly after the last receipt and
 * only if its receipt would be visible before expiry. No hypothetical orders are chained.
 */
export function saleWindows(t: Trace, book: (at: number, held: bigint) => Tick, fee: bigint) {
  const receipts = [...t.fills, ...t.failed].sort((a, b) => a.timestamp - b.timestamp);
  const byTime = new Map(receipts.map((r) => [r.timestamp, r]));
  const sells = new Map(t.events.filter((e) => e.side === 'sell' && e.action === 'submit').map((e) => [e.at, e]));
  const projections = new Map(t.decisions.filter((d) => d.projection).map((d) => [d.at, d]));
  const end = t.startMs + HOURS * HOUR;
  assert(byTime.size === receipts.length && fee > 0n && !t.fills.some((r) => r.partial));
  let held = 0n,
    cost = 0n,
    paid = 0n,
    failedFees = 0n,
    failures = 0;
  const tally = {
    exposed: 0,
    unavailable: 0,
    unfunded: 0,
    blocked: 0,
    belowCost: 0,
    feeBurden: 0,
    stale: 0,
    clearing: 0,
    taken: 0,
  };
  const actions: { at: string; action: string; paidFailures: number; wouldClear: boolean; submitted: boolean }[] = [];
  for (let at = t.startMs; at < end; at += HOUR) {
    const r = byTime.get(at);
    if (r) {
      assert(r.quotedAt === at - HOUR);
      const charge = units(r.fee);
      paid += charge;
      cost += charge;
      if (r.side === 'sell') {
        assert(held > 0n && charge === fee);
        if ('reason' in r) {
          failedFees += charge;
          failures++;
        } else {
          assert.equal(held, units(r.input));
          held = cost = failedFees = 0n;
          failures = 0;
        }
      } else if (!('reason' in r)) {
        assert.equal(held, 0n);
        cost += units(r.input);
        held = units(r.output);
      }
    }
    if (failures) tally.exposed++;
    const e = sells.get(at),
      d = projections.get(at);
    if (e || d) assert(!r && held > 0n);
    if (!held || r || at + HOUR >= end) {
      if (failures) tally.unavailable++;
      continue;
    }
    if (!e && !d && !failures) continue;
    const { out, legal } = book(at, held);
    const wouldClear = book(at + HOUR, held).out >= out;
    if (e) {
      assert(legal && BigInt(e.input) === held && BigInt(e.minimum) === out);
      const receipt = byTime.get(at + HOUR);
      assert(receipt && receipt.side === 'sell' && ('reason' in receipt ? !wouldClear : wouldClear));
    }
    if (d) {
      assert.equal(d.projection!.failures, failures);
      assert(legal && BigInt(d.minimum) === out && out > cost + fee);
      assert.equal(!!e, ['submit', 'advance'].includes(d.projection!.action));
    }
    if (e || d)
      actions.push({
        at: new Date(at).toISOString(),
        action: d?.projection?.action ?? 'unchanged',
        paidFailures: failures,
        wouldClear,
        submitted: !!e,
      });
    if (!failures) continue;
    if (paid + fee > units('2')) tally.unfunded++;
    else if (!legal) tally.blocked++;
    else if (out <= cost + fee - failedFees) tally.belowCost++;
    else if (out <= cost + fee) tally.feeBurden++;
    else if (!wouldClear) tally.stale++;
    else {
      tally.clearing++;
      if (e) tally.taken++;
    }
  }
  const { exposed, taken, clearing, ...rest } = tally;
  assert.equal(exposed, clearing + Object.values(rest).reduce((a, b) => a + b, 0));
  assert(taken <= clearing);
  return { tally, actions };
}

/** Reconcile every hour with the independently reconstructed receipt episodes. */
export function windowAudit() {
  const panels = comparisonPanels('smart-ten-forward');
  assert.equal(panelDigest(panels.older), '25d017c90a6998335896b8b2acfa2b40ff790da020edf5168f8ec0895602e9e9');
  assert.equal(panelDigest(panels.recent), '15ab7fd830e7f29d67e2fa70ba7b3305a7686d11933121d7d2d7927db3510dcd');
  const rates = smartTenForwardObservation().fees;
  const fee = units(rates.sellNetworkFeeXor),
    rate = units(rates.sellSwapFeePercent);
  const reports = JSON.parse(readFileSync('docs/reports/smart-retry/retry-audit.json', 'utf8')) as ReturnType<
    typeof import('./smart-retry-audit').retryAudit
  >;
  return (['wait', 'retry'] as const).flatMap((arm) => {
    const traces: Trace[] = JSON.parse(readFileSync('docs/reports/smart-' + arm + '/fills.json', 'utf8'));
    return reports
      .filter((row) => row.scenario !== 'direct')
      .map((row) => {
        const selected = traces.filter((t) => t.scenario === row.scenario && (row.daily || !t.phase));
        assert.equal(selected.length, row.accepted);
        const divisor = row.scenario === 'delayHalf' ? 2n : 1n;
        const rows = selected.map((t) => {
          assert(t.arm === arm && (t.panel === 'older' || t.panel === 'recent'));
          const m = panels[t.panel],
            start = m.timestamps.indexOf(t.startMs);
          assert(start >= 0 && start + HOURS <= m.timestamps.length);
          const data = saleWindows(
            t,
            (at, held) => {
              const i = start + (at - t.startMs) / HOUR;
              assert.equal(m.timestamps[i], at);
              const x = m.xorReserves[i] / divisor,
                y = m.tokenReserves[i] / divisor;
              return { legal: 19n * held <= y, out: quotedCredit('sell', held, x, y, rate, 50n) };
            },
            fee
          );
          return { startUtc: new Date(t.startMs).toISOString(), ...data };
        });
        const totals = rows
          .map((r) => r.tally)
          .reduce((a, b) => {
            const sum = { ...a };
            for (const key of Object.keys(a) as (keyof typeof a)[]) sum[key] += b[key];
            return sum;
          });
        assert.equal(totals.exposed, row[arm].exposureHours);
        const actions = rows.flatMap((r) => r.actions);
        const groups = Object.fromEntries(
          ['advance', 'defer', 'skip', 'submit', 'unchanged'].map((key) => {
            const matches = actions.filter((a) => a.action === key);
            return [
              key,
              {
                count: matches.length,
                uniqueHours: new Set(matches.map((a) => a.at)).size,
                clear: matches.filter((a) => a.wouldClear).length,
                afterFailure: matches.filter((a) => a.paidFailures).length,
              },
            ];
          })
        );
        return {
          arm,
          scenario: row.scenario,
          daily: row.daily,
          totals,
          groups,
          rows: rows.filter((r) => r.actions.length || r.tally.exposed),
        };
      });
  });
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  assert.equal(process.argv.length, 2);
  process.stdout.write(JSON.stringify(windowAudit(), null, 2) + '\n');
}
