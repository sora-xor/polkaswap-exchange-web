/** Reconcile all audited branches independently of the simulator's decision rule. */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it, expect } from 'vitest';
import { cashFlows } from '../../../../scripts/bots/smart-cadence-audit';
import { exitAttribution } from '../../../../scripts/bots/smart-opportunity-attribution';
import type { withOpportunityAudit } from '../../../../scripts/bots/smart-opportunity-audit';
import { opportunitySources, opportunityStudy } from '../../../../scripts/bots/smart-opportunity-ledger';
import type { OpportunityEvent } from '../../../../scripts/bots/smart-opportunity-rule';
import { HOUR, HOURS, units } from '../../../../scripts/bots/smart-validation-replay';

const folder = 'docs/reports/smart-opportunity/';
type Audit = ReturnType<ReturnType<typeof withOpportunityAudit>['audit']>;
type ParametersForCash = Parameters<typeof cashFlows>[0];
interface Trace extends ParametersForCash {
  scenario: string;
  arm: string;
  startMs: number;
  events: OpportunityEvent[];
}

describe('isolated missed exit experiment', () => {
  it('pins all sources and refuses to overwrite a prior run', () => {
    const saved = JSON.parse(readFileSync(folder + 'summary.json', 'utf8'));
    expect(opportunitySources()).toEqual(saved.files);
    const temp = mkdtempSync(join(tmpdir(), 'opportunity-test-'));
    try {
      expect(() => opportunityStudy(temp)).toThrow(/EEXIST/);
    } finally {
      rmSync(temp, { recursive: true, force: true });
    }
  });
  it('holds scores and terms fixed across future shocks and isolates each forced decision', () => {
    expect(
      execFileSync(
        process.execPath,
        ['--import', 'tsx', 'tests/unit/scripts/bots/fixtures/smart-opportunity-causality.ts'],
        { encoding: 'utf8' }
      )
    ).toBe('');
  }, 20000);

  it('reprices all sale alternatives and compares only exact two-hour observations', () => {
    const rows = exitAttribution();
    assert.deepEqual(rows, JSON.parse(readFileSync(folder + 'attribution.json', 'utf8')));
    expect(rows).toHaveLength(63);
    expect(rows.filter((r) => r.twoHourMarkedDifferenceXor !== null)).toHaveLength(43);
    const waits = rows.filter((r) => r.action === 'wait' && !r.scenario.startsWith('quote'));
    expect(waits).toHaveLength(9);
    expect(waits.filter((r) => units(r.finalCashDifferenceXor) < 0n)).toHaveLength(4);
    const flips = waits.filter(
      (r) => units(r.twoHourMarkedDifferenceXor!) < 0n && units(r.finalCashDifferenceXor) > 0n
    );
    expect(flips.map((r) => r.finalCashDifferenceXor)).toEqual(Array(3).fill('0.100020612589707326'));
    const earlySale = rows.find((r) => r.scenario === 'delay' && r.start.startsWith('2026-12'));
    expect(earlySale).toMatchObject({
      action: 'submit',
      submitReceipt: 'filled',
      finalCashDifferenceXor: '0.263059846557721097',
    });
  });

  it('pays for every submission exactly once and reconciles both branches for every scored exit', () => {
    const traces: Trace[] = JSON.parse(readFileSync(folder + 'fills.json', 'utf8'));
    const audits: Audit = JSON.parse(readFileSync(folder + 'audit.json', 'utf8'));
    const rows = readFileSync(folder + 'grants.csv', 'utf8')
      .trimEnd()
      .split('\n')
      .map((s) => s.split(','))
      .filter((r) => r[2] === '0' && r[4] === 'opportunity');
    let decisions = 0,
      submissions = 0,
      waits = 0;
    for (const trace of traces.filter((t) => t.arm === 'opportunity')) {
      const receipts = [...trace.fills, ...trace.failed];
      const matching = rows.filter((r) => Date.parse(r[0]) === trace.startMs && r[3] === trace.scenario);
      assert.equal(matching.length, 1);
      const row = matching[0];
      assert.equal(cashFlows(trace).cash, units(row[6]));
      assert.equal(receipts.length, trace.events.filter((e) => e.action === 'submit').length);
      let waited = false;
      let lastReceipt = 0;
      for (const e of trace.events) {
        assert(e.at > lastReceipt);
        const matches = receipts.filter((r) => r.quotedAt === e.at);
        assert.equal(matches.length, Number(e.action === 'submit'));
        if (e.side === 'buy') {
          assert(e.preferred && BigInt(e.preferred) >= BigInt(e.input));
          assert.equal(e.score, undefined);
        } else assert(e.originalTarget && BigInt(e.minimum) >= BigInt(e.originalTarget));
        if (e.action === 'wait') {
          waits++;
          assert(e.score && !waited && e.side === 'sell');
          waited = true;
        } else {
          submissions++;
          const receipt = matches[0];
          assert.equal(receipt.side, e.side);
          assert.equal(units(receipt.fee), BigInt(e.fee));
          lastReceipt = receipt.timestamp;
          if ('output' in receipt) {
            assert.equal(units(receipt.input), BigInt(e.input));
            assert(units(receipt.output) >= BigInt(e.minimum));
            if (e.side === 'buy') waited = false;
          }
        }
        if (!e.score) continue;
        assert(e.at < trace.startMs + (HOURS - 6) * HOUR);
        assert.equal(e.score.wait, e.action === 'wait');
        const a = audits[decisions++];
        assert.deepEqual([a.at, a.scenario, a.startMs, a.action], [e.at, trace.scenario, trace.startMs, e.action]);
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
        assert.equal(a.wait.netReceiptXor, null);
        // An intrahour receipt can be the last observation on only one branch.
        for (const mark of [a.submit.markTime, a.wait.markTime]) {
          assert(mark > e.at + HOUR && mark <= e.at + 2 * HOUR);
          if (!a.scenario.startsWith('quote')) assert.equal(mark, e.at + 2 * HOUR);
        }
        const net = units(a.submit.netReceiptXor!);
        if (a.submit.receipt === 'failed') assert.equal(net, -BigInt(e.fee));
        else assert(a.submit.receipt === 'filled' && net >= BigInt(e.minimum) - BigInt(e.fee));
        assert.equal(units(a.missedCashXor), units(a.submit.cashXor) - units(a.wait.cashXor));
        assert.equal(units(a.missedMarkedXor), units(a.submit.markedXor) - units(a.wait.markedXor));
      }
    }
    expect([decisions, submissions, waits]).toEqual([63, 331, 18]);
    expect(audits).toHaveLength(decisions);
  });
});
