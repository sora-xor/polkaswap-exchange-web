/** Verify the archived branch results, evolving delays, and independent fee ledger. */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it, expect } from 'vitest';
import { comparisonPanels, smartTenForwardObservation } from '../../../../scripts/bots/super-smart-compare';
import { cashFlows, quotedCredit } from '../../../../scripts/bots/smart-cadence-audit';
import type { withOpportunityAudit } from '../../../../scripts/bots/smart-opportunity-audit';
import { continuationSources, continuationStudy } from '../../../../scripts/bots/smart-continuation-ledger';
import type { ContinuationEvent } from '../../../../scripts/bots/smart-continuation-rule';
import type { switchDiagnostic } from '../../../../scripts/bots/smart-continuation-diagnostic';
import { HOUR, HOURS, units } from '../../../../scripts/bots/smart-validation-replay';

const folder = 'docs/reports/smart-continuation/';
type Trace = Parameters<typeof cashFlows>[0] & {
  arm: string;
  panel: 'older' | 'recent';
  startMs: number;
  scenario: string;
  events: ContinuationEvent[];
};
type Audit = ReturnType<ReturnType<typeof withOpportunityAudit>['audit']>;

describe('isolated continuation ledger', () => {
  it('requires fixed sources and a new output directory', () => {
    expect(continuationSources()).toEqual(JSON.parse(readFileSync(folder + 'summary.json', 'utf8')).files);
    const dir = mkdtempSync(join(tmpdir(), 'continuation-test-'));
    try {
      expect(() => continuationStudy(dir)).toThrow(/EEXIST/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
  it('preserves every earlier decision when future quotes, delays and failures are changed', () => {
    expect(
      execFileSync(
        process.execPath,
        ['--import', 'tsx', 'tests/unit/scripts/bots/fixtures/smart-continuation-causality.ts'],
        { encoding: 'utf8' }
      )
    ).toBe('');
  }, 20000);

  it('independently reprices every deferred sale on its actual quote and inclusion pools', () => {
    const panels = comparisonPanels('smart-ten-forward');
    const traces: Trace[] = JSON.parse(readFileSync(folder + 'fills.json', 'utf8'));
    const audits: Audit = JSON.parse(readFileSync(folder + 'audit.json', 'utf8'));
    const rate = units(smartTenForwardObservation().fees.sellSwapFeePercent);
    let n = 0;
    for (const trace of traces.filter((t) => t.arm === 'continuation')) {
      const { scenario, startMs, panel } = trace;
      const market = panels[panel];
      for (const e of trace.events.filter((e) => e.action === 'wait')) {
        const row = audits.find((r) => r.startMs === startMs && r.scenario === scenario && r.at === e.at);
        assert(row && ['delay', 'delayHalf', 'mixed', 'delayHeadroom'].includes(scenario));
        const depth = scenario === 'delayHalf' ? 2n : 1n;
        const delay = scenario === 'mixed' && Math.floor(e.at / (24 * HOUR)) % 2 === 1 ? 0 : HOUR;
        const proceeds = (at: number, bps: bigint) => {
          const i = market.timestamps.indexOf(at);
          assert(i >= 0);
          return quotedCredit(
            'sell',
            BigInt(e.input),
            market.xorReserves[i] / depth,
            market.tokenReserves[i] / depth,
            rate,
            bps
          );
        };
        const floor = proceeds(e.at, 50n);
        assert.equal(BigInt(e.minimum), floor);
        const output = proceeds(e.at + delay, scenario === 'delayHeadroom' ? 25n : 50n);
        assert.equal(row.submit.receipt, output < floor ? 'failed' : 'filled');
        assert.equal(units(row.submit.netReceiptXor!), (output < floor ? 0n : output) - BigInt(e.fee));
        n++;
      }
    }
    expect(n).toBe(5);
  });

  it('reconstructs receipt history, forecast, terminal cash and independent branch differences', () => {
    const traces: Trace[] = JSON.parse(readFileSync(folder + 'fills.json', 'utf8'));
    const audit: Audit = JSON.parse(readFileSync(folder + 'audit.json', 'utf8'));
    const rows = readFileSync(folder + 'grants.csv', 'utf8')
      .trimEnd()
      .split('\n')
      .map((r) => r.split(','))
      .filter((r) => r[2] === '0');
    let decisions = 0,
      submissions = 0,
      waits = 0;
    for (const t of traces) {
      const selected = rows.filter((r) => Date.parse(r[0]) === t.startMs && r[3] === t.scenario && r[4] === t.arm);
      assert.equal(selected.length, 1);
      const row = selected[0];
      assert.equal(cashFlows(t).cash, units(row[6]));
      if (t.arm === 'control') continue;
      const receipts = [...t.fills, ...t.failed].sort((a, b) => a.timestamp - b.timestamp);
      let n = 0,
        sum = 0n,
        last = 0n,
        previous = 0,
        waitAt = 0;
      for (const e of t.events) {
        assert(e.at > previous);
        assert.equal(e.settled, n);
        assert.equal(BigInt(e.lagMs), last);
        if (last) {
          const age = BigInt(e.at - previous),
            day = 24n * BigInt(HOUR),
            count = BigInt(n + 1);
          const numerator = last * day * count + (sum + BigInt(HOUR / 2)) * age;
          const divisor = count * (day + age);
          assert.equal(BigInt(e.forecastMs!), numerator / divisor + BigInt(numerator % divisor !== 0n));
        } else assert.equal(e.forecastMs, undefined);
        if (e.side === 'buy') assert(e.preferred && BigInt(e.input) <= BigInt(e.preferred));
        else assert(e.originalTarget && BigInt(e.minimum) >= BigInt(e.originalTarget));
        if (e.score) {
          assert(e.side === 'sell' && e.at > waitAt + HOUR && e.at < t.startMs + (HOURS - 6) * HOUR);
          assert.equal(e.score.wait, e.action === 'wait');
          const a = audit[decisions++];
          assert.deepEqual([a.at, a.scenario, a.startMs, a.action], [e.at, t.scenario, t.startMs, e.action]);
          const actual = a[e.action];
          assert.deepEqual(
            [
              actual.cashXor,
              actual.markedXor,
              actual.feesXor,
              actual.drawdownBps,
              actual.open,
              actual.failed,
              actual.pending,
            ],
            [row[6], row[7], row[8], Number(row[9]), row[12] === 'true', Number(row[13]), row[14] === 'true']
          );
          assert.equal(a.wait.receipt, 'none');
          assert.equal(units(a.missedCashXor), units(a.submit.cashXor) - units(a.wait.cashXor));
          assert.equal(units(a.missedMarkedXor), units(a.submit.markedXor) - units(a.wait.markedXor));
          const net = units(a.submit.netReceiptXor!);
          if (a.submit.receipt === 'failed') assert.equal(net, -BigInt(e.fee));
          else assert(a.submit.receipt === 'filled' && net >= BigInt(e.minimum) - BigInt(e.fee));
        }
        if (e.action === 'wait') {
          assert(
            e.score && BigInt(e.score.worstOmissionSaving) > 0n && BigInt(e.score.worstOmissionSquaredSaving) > 0n
          );
          assert(BigInt(e.score.submitFailures) > BigInt(e.score.waitFailures));
          waitAt = e.at;
          waits++;
          continue;
        }
        const r = receipts[n++];
        assert.equal(r.quotedAt, e.at);
        assert.equal(r.side, e.side);
        assert.equal(units(r.fee), BigInt(e.fee));
        if ('output' in r) {
          assert.equal(units(r.input), BigInt(e.input));
          assert(units(r.output) >= BigInt(e.minimum));
        }
        previous = r.timestamp;
        const elapsed = r.timestamp - e.at;
        assert(elapsed >= 0);
        last = BigInt(elapsed <= 300000 ? 0 : Math.min(elapsed, HOUR));
        sum += last;
        submissions++;
      }
      assert.equal(n, receipts.length);
    }
    expect([decisions, submissions, waits]).toEqual([77, 346, 5]);
    expect(audit).toHaveLength(decisions);
  });

  it('reproduces all switch branches and finds opposing outcomes with the same prefix', () => {
    // The patched TypeScript ledger is outside Vite's project. Load it with the actual CLI resolver.
    const rows: ReturnType<typeof switchDiagnostic> = JSON.parse(
      execFileSync(process.execPath, ['--import', 'tsx', 'scripts/bots/smart-continuation-diagnostic.ts'], {
        encoding: 'utf8',
      })
    );
    assert.deepEqual(rows, JSON.parse(readFileSync(folder + 'switches.json', 'utf8')));
    expect(rows).toHaveLength(66);
    const waits = rows.filter((r) => r.action === 'wait');
    expect(waits).toHaveLength(4);
    expect(new Set(waits.map((r) => r.hash)).size).toBe(1);
    for (const w of waits) {
      expect(w.submitReceipt).toBe(w.lag === 0 ? 'filled' : 'failed');
      expect(units(w.submitMinusWaitMarkedXor) > 0n).toBe(w.lag === 0);
    }
    expect(new Set(waits.map((w) => w.lag))).toEqual(new Set([0, 60]));
  }, 60000);
});
