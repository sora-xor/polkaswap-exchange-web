// @vitest-environment node
/** Reconcile timing diagnostics with the ledger and test that veto causes are mutually exclusive. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { it, expect } from 'vitest';
import { quoteReason, timingDiagnostics, timingSlippage } from '../../../../scripts/bots/smart-timing-diagnostics';
const folder = 'docs/reports/smart-timing/';
it('assigns one reason using only surviving amounts', () => {
  const pass = {
    input: '20',
    capacity: true,
    supported: true,
    wait: false,
    stale: 0,
    edge: '0',
    fastValue: '0',
    slowValue: '0',
  };
  const large = { ...pass, capacity: false };
  const uneconomic = { ...pass, supported: false };
  const wait = { ...pass, wait: true };
  expect(quoteReason([large])).toBe('capacity');
  expect(quoteReason([large, uneconomic])).toBe('cost');
  expect(quoteReason([large, uneconomic, wait])).toBe('wait');
  expect(quoteReason([large, wait, pass])).toBe('submit');
  expect(() => quoteReason([])).toThrow();
  expect(() => timingDiagnostics('invalid')).toThrow();
});
it('accounts for every traced veto and buy in the three completed markets', () => {
  const audit: { rows: ReturnType<typeof timingDiagnostics>; failures: ReturnType<typeof timingSlippage> } = JSON.parse(
    readFileSync(folder + 'diagnostics.json', 'utf8')
  );
  const traces: (Parameters<typeof timingSlippage>[0][number] & { vetoes?: number })[] = JSON.parse(
    readFileSync(folder + 'fills.json', 'utf8')
  );
  assert.equal(audit.rows.length, 351);
  assert.equal(new Set(audit.rows.map((r) => [r.startUtc, r.scenario].join())).size, 351);
  for (const r of audit.rows) {
    const { capacity, cost, wait, submit, aboveCap, downsize } = r.counts;
    assert(aboveCap <= downsize && downsize <= submit);
    if (r.phase) {
      assert(!r.decisions);
      continue;
    }
    const trace = traces.find(
      (t) => t.arm === 'timing' && t.scenario === r.scenario && t.startMs === Date.parse(r.startUtc)
    );
    assert(trace && r.decisions);
    assert.equal(capacity + cost + wait, trace.vetoes ?? 0);
    assert.equal(submit, r.decisions.filter((d) => d.input).length);
    const buy = trace.events!.filter((e) => e.side === 'buy');
    assert.deepEqual(
      r.decisions.filter((d) => d.input).map((d) => [Date.parse(d.at), d.input]),
      buy.map((e) => [e.at, e.input])
    );
    for (const d of r.decisions) {
      assert.equal(d.reason === 'capacity', BigInt(d.cap) < BigInt(d.minimum));
      if (d.input) assert(BigInt(d.input) <= BigInt(d.cap));
    }
  }
  expect(timingSlippage(traces)).toEqual(audit.failures);
});

it('checks the capacity limit independently on every original and delayed hourly buy plus the first rejected quote', async () => {
  const { comparisonPanels, smartTenForwardObservation } = await import('../../../../scripts/bots/super-smart-compare');
  const { units } = await import('../../../../scripts/bots/smart-validation-replay');
  const panels = comparisonPanels('smart-ten-forward');
  const scale = 10n ** 20n;
  const keep = scale - units(smartTenForwardObservation().fees.swapFeePercent);
  type Forecast = ReturnType<typeof import('../../../../scripts/bots/smart-timing-rule').timingOrder>['forecast'];
  type Row = {
    arm: string;
    scenario: string;
    panel: 'older' | 'recent';
    firstVeto?: { at: number; forecast: Forecast };
    events: { side: string; at: number; input: string; recovery: Forecast }[];
  };
  const data: Row[] = JSON.parse(readFileSync(folder + 'fills.json', 'utf8'));
  let audited = 0;
  for (const r of data) {
    if (r.arm !== 'timing' || !['direct', 'delay', 'delayHalf'].includes(r.scenario)) continue;
    const market = panels[r.panel];
    const quotes: { at: number; forecast: Forecast; input?: string }[] = r.events
      .filter((e) => e.side === 'buy')
      .map((e) => ({ at: e.at, forecast: e.recovery, input: e.input }));
    if (r.firstVeto) quotes.push(r.firstVeto);
    for (const { at, forecast: f, input } of quotes) {
      const j = market.timestamps.indexOf(at);
      assert(j >= 502);
      const xs = market.xorReserves,
        ts = market.tokenReserves,
        x = xs[j],
        t = ts[j];
      const cap = BigInt(f.cap);
      const safe = (q: bigint) => {
        const n = (q * keep) / scale;
        const held = (n * t) / (x + n);
        if (38n * held > t) return false;
        for (let i = j - 502; i < j; i++) {
          const a = (x * xs[i + 1]) / xs[i],
            b = (t * ts[i + 1]) / ts[i];
          const h = (n * b) / (a + n);
          if (38n * held > b || 38n * h > b) return false;
          if (i + 2 <= j && 38n * h > (t * ts[i + 2]) / ts[i]) return false;
        }
        return true;
      };
      assert(safe(cap));
      const ceiling = BigInt(f.alternatives[0].input);
      assert(cap <= ceiling && (cap === ceiling || !safe(cap + 1n)));
      if (input) assert(safe(BigInt(input)));
      audited++;
    }
  }
  assert(audited > 0);
});
