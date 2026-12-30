/** After scoring, compare identical decisions under different subsequent delays. Print JSON to stdout only. */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { withOpportunityAudit } from './smart-opportunity-audit';
import type { OpportunityEvent } from './smart-opportunity-rule';
import { latencySchedule, stressClocks } from './smart-continuation-clocks';
import { withContinuationLedger } from './smart-continuation-ledger';
import { HOUR } from './smart-validation-replay';

/** Group by the grant, signal time and the entire observable receipt and decision prefix. */
export function switchDiagnostic() {
  const archived: ReturnType<typeof stressClocks> = JSON.parse(
    readFileSync('docs/reports/smart-continuation/clocks.json', 'utf8')
  );
  return withContinuationLedger((run) => {
    const { collect, audit } = withOpportunityAudit(run);
    const traces: Parameters<typeof audit>[0] = [];
    const prefixes: { hash: string; lag: number; period: number; invert: boolean }[] = [];
    const checked = stressClocks((market, strategy, from, to, costs, cache, options) => {
      const startMs = market.timestamps[from];
      const events: OpportunityEvent[] = [];
      const result = collect(market, strategy, from, to, costs, cache, {
        ...options,
        observeOpportunity: (e) => events.push(e),
      });
      const index = traces.length;
      const periodInfo = archived[Math.floor(index / 10)];
      const { period, invert } = periodInfo;
      assert.equal(Date.parse(periodInfo.sessions.filter((r) => r.review === 'accepted')[index % 10].start), startMs);
      const times = latencySchedule(market.timestamps.slice(from, to), period, invert);
      assert.deepEqual(times, options.production?.byClose);
      traces.push({ scenario: String(index), startMs, events, arm: 'opportunity' });
      for (const e of events) {
        if (!e.score) continue;
        const through = {
          startMs,
          at: e.at,
          events: events.filter((s) => s.at <= e.at),
          fills: result.fills.filter((f) => f.timestamp < e.at),
          failed: result.failedFills?.filter((f) => f.timestamp < e.at),
        };
        prefixes.push({
          hash: createHash('sha256').update(JSON.stringify(through)).digest('hex'),
          period,
          invert,
          lag: times.get(e.at)!.inclusionMinutes,
        });
      }
      return result;
    });
    assert.deepEqual(checked, archived);
    const outcomes = audit(traces);
    assert.equal(outcomes.length, prefixes.length);
    return outcomes.map((row, i) => ({
      ...prefixes[i],
      start: new Date(row.startMs).toISOString(),
      hour: (row.at - row.startMs) / HOUR,
      action: row.action,
      submitReceipt: row.submit.receipt,
      submitMinusWaitCashXor: row.missedCashXor,
      submitMinusWaitMarkedXor: row.missedMarkedXor,
      submitMinusWaitFailures: row.submit.failed - row.wait.failed,
      submitMinusWaitDrawdownBps: row.submit.drawdownBps - row.wait.drawdownBps,
    }));
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  process.stdout.write(JSON.stringify(switchDiagnostic(), null, 2) + '\n');
