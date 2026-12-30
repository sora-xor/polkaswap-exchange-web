/**
 * Separate, post-score diagnostics of the first submitted buy in the four simulated markets.
 * node --import tsx scripts/bots/smart-recovery-calibration.ts PATH_TO_FILLS_JSON > NEW_FILE.json
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import type { QuantFailedFill, QuantFill } from '@/features/bot-trading/quant-loop';
import type { RecoveryForecast } from './smart-recovery-rule';
import { units } from './smart-validation-replay';

interface Trace {
  arm: string;
  scenario: string;
  startMs: number;
  fills: QuantFill[];
  failed: QuantFailedFill[];
  events?: { side: string; at: number; input: string; recovery?: RecoveryForecast }[];
}

/** Record observed failure and fee-positive disposal as separate binary outcomes. */
export function firstOutcome(trace: Trace, branch: number) {
  const first = trace.events?.[0];
  const receipts = [...trace.fills, ...trace.failed].sort((a, b) => a.timestamp - b.timestamp);
  if (!first) {
    assert.equal(receipts.length, 0);
    return;
  }
  assert(first.side === 'buy' && first.recovery && !first.recovery.veto);
  const { alternatives, origins } = first.recovery;
  const assessment = alternatives.find((a) => a.input === first.input)?.branches[branch];
  assert(assessment && origins > 0);
  const r = receipts[0];
  assert(r && first.at === r.quotedAt && r.side === 'buy');
  const failed = 'reason' in r;
  let profitable = false;
  if (!failed) {
    assert.equal(units(r.input), BigInt(first.input));
    let balance = -units(r.input) - units(r.fee);
    let held = units(r.output);
    for (const sale of receipts.slice(1)) {
      assert(sale.side === 'sell');
      balance -= units(sale.fee);
      if ('reason' in sale) continue;
      held -= units(sale.input);
      balance += units(sale.output);
      assert(held >= 0n && held > 0n === !!sale.partial);
      if (!held) {
        profitable = balance > 0n;
        break;
      }
    }
  }
  assert(
    assessment.recovered >= 0 && assessment.failedBuys >= 0 && assessment.failedBuys + assessment.recovered <= origins
  );
  return {
    startMs: trace.startMs,
    origins,
    failed: Number(failed),
    profitable: Number(profitable),
    failedPaths: assessment.failedBuys,
    profitablePaths: assessment.recovered,
  };
}

/**
 * Standalone safety check for the selected size. Reject a lot whose own best branch
 * cannot cover cost even after removing its worst origin. This post-score check
 * cannot change the historical ledger or upgrade a research result.
 */
export function passesOwnCostCheck(input: string, forecast: RecoveryForecast) {
  const matching = forecast.alternatives.filter((a) => a.input === input);
  if (forecast.veto || matching.length !== 1 || matching[0].branches.length !== 4) return false;
  return matching[0].branches.some((b) => BigInt(b.bestOmission) > 0n);
}

/** Equal weight per actual first submission. Only dimensionless frequencies enter the Brier scores. */
export function recoveryCalibration(traces: Trace[]) {
  return ['direct', 'half', 'delay', 'delayHalf'].map((scenario, branch) => {
    const group = traces.filter((t) => t.arm === 'recovery' && t.scenario === scenario);
    assert(group.length === 10 && new Set(group.map((t) => t.startMs)).size === group.length);
    const buys = group.flatMap((t) => (t.events ?? []).filter((e) => e.side === 'buy'));
    const rejected = buys
      .filter((e) => !e.recovery || !passesOwnCostCheck(e.input, e.recovery))
      .map((e) => ({ at: e.at, input: e.input }));
    const rows = group.map((t) => firstOutcome(t, branch)).filter((r) => r !== undefined);
    const summarize = (key: 'failed' | 'profitable') => {
      if (!rows.length) return null;
      const p = (r: (typeof rows)[number]) => r[key === 'failed' ? 'failedPaths' : 'profitablePaths'] / r.origins;
      return {
        observed: rows.reduce((n, r) => n + r[key], 0),
        predictedFraction: rows.reduce((n, r) => n + p(r), 0) / rows.length,
        brier: rows.reduce((n, r) => n + (p(r) - r[key]) ** 2, 0) / rows.length,
      };
    };
    return {
      scenario,
      allBuyOrders: buys.length,
      allSizesPassed: rejected.length === 0,
      rejectedByOwnCostCheck: rejected,
      submitted: rows.length,
      skipped: group.length - rows.length,
      failed: summarize('failed'),
      profitable: summarize('profitable'),
      rows,
    };
  });
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  assert(process.argv.length === 3);
  process.stdout.write(
    JSON.stringify(recoveryCalibration(JSON.parse(readFileSync(process.argv[2], 'utf8'))), null, 2) + '\n'
  );
}
