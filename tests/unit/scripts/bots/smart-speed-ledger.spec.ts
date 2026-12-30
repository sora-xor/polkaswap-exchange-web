/** Reconcile the speed study with settled receipts and the separately reversed sale decisions. */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it, expect } from 'vitest';
import { cashFlows } from '../../../../scripts/bots/smart-cadence-audit';
import type { ContinuationEvent } from '../../../../scripts/bots/smart-continuation-rule';
import type { withOpportunityAudit } from '../../../../scripts/bots/smart-opportunity-audit';
import { speedSources, speedStudy } from '../../../../scripts/bots/smart-speed-ledger';
import { units } from '../../../../scripts/bots/smart-validation-replay';

const folder = 'docs/reports/smart-speed/';
type Trace = Parameters<typeof cashFlows>[0] & {
  arm: 'speed' | 'control';
  startMs: number;
  scenario: string;
  events: ContinuationEvent[];
};
type Audit = ReturnType<ReturnType<typeof withOpportunityAudit>['audit']>;

describe('speed study ledger', () => {
  it('checks every source pin and refuses to overwrite a previous study', () => {
    expect(speedSources()).toEqual(JSON.parse(readFileSync(folder + 'summary.json', 'utf8')).files);
    const dir = mkdtempSync(join(tmpdir(), 'speed-test-'));
    try {
      expect(() => speedStudy(dir)).toThrow(/EEXIST/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('keeps decisions causal and settles the four previously deferred sales under their original clocks', () => {
    // Use the CLI resolver for the temporary ledger built outside the Vite project.
    expect(
      execFileSync(process.execPath, ['--import', 'tsx', 'tests/unit/scripts/bots/fixtures/smart-speed-causality.ts'], {
        encoding: 'utf8',
      })
    ).toBe('');
  }, 60000);

  it('reconstructs spendable XOR and reconciles every scored submission with the separate wait replay', () => {
    const traces: Trace[] = JSON.parse(readFileSync(folder + 'fills.json', 'utf8'));
    const audit: Audit = JSON.parse(readFileSync(folder + 'audit.json', 'utf8'));
    const rows = readFileSync(folder + 'grants.csv', 'utf8')
      .trimEnd()
      .split('\n')
      .map((r) => r.split(','))
      .filter((r) => r[2] === '0');
    expect(traces).toHaveLength(240);
    let decisions = 0,
      submissions = 0,
      shadowWaits = 0,
      smaller = 0;
    for (const t of traces) {
      const selected = rows.filter((r) => Date.parse(r[0]) === t.startMs && r[3] === t.scenario && r[4] === t.arm);
      assert.equal(selected.length, 1);
      const row = selected[0];
      assert.equal(cashFlows(t).cash, units(row[6]));
      if (t.arm === 'control') continue;
      const receipts = [...t.fills, ...t.failed].sort((a, b) => a.timestamp - b.timestamp);
      assert.equal(t.events.length, receipts.length);
      for (const [i, e] of t.events.entries()) {
        const r = receipts[i];
        assert.equal(e.action, 'submit');
        assert.equal(e.settled, i);
        assert.equal(r.quotedAt, e.at);
        assert.equal(r.side, e.side);
        assert.equal(units(r.fee), BigInt(e.fee));
        if ('output' in r) {
          assert.equal(units(r.input), BigInt(e.input));
          assert(units(r.output) >= BigInt(e.minimum));
        }
        if (e.side === 'buy') {
          assert(e.preferred && BigInt(e.input) <= BigInt(e.preferred));
          if (e.input !== e.preferred) {
            assert(i > 0 && e.lagMs > 0 && e.forecastMs);
            smaller++;
          }
        } else assert(e.originalTarget && BigInt(e.minimum) >= BigInt(e.originalTarget));
        submissions++;
        if (!e.score) continue;
        const a = audit[decisions++];
        assert.deepEqual([a.at, a.startMs, a.scenario, a.action], [e.at, t.startMs, t.scenario, 'submit']);
        const { submit, wait } = a;
        assert.deepEqual(
          [
            submit.cashXor,
            submit.markedXor,
            submit.feesXor,
            submit.drawdownBps,
            submit.open,
            submit.failed,
            submit.pending,
          ],
          [row[6], row[7], row[8], Number(row[9]), row[12] === 'true', Number(row[13]), row[14] === 'true']
        );
        assert.equal(wait.receipt, 'none');
        assert.equal(submit.receipt, 'output' in r ? 'filled' : 'failed');
        assert.equal(units(submit.netReceiptXor!), ('output' in r ? units(r.output) : 0n) - units(r.fee));
        assert.equal(units(a.missedCashXor), units(submit.cashXor) - units(wait.cashXor));
        assert.equal(units(a.missedMarkedXor), units(submit.markedXor) - units(wait.markedXor));
        if (e.score.wait) {
          shadowWaits++;
          if (t.scenario === 'delayHeadroom') {
            assert.equal(submit.receipt, 'filled');
            assert(!submit.open && wait.open && units(a.missedCashXor) > 0n && units(a.missedMarkedXor) > 0n);
          }
        }
      }
    }
    expect(audit).toHaveLength(decisions);
    expect([decisions, submissions, shadowWaits, smaller]).toEqual([76, 347, 5, 3]);
  });
});
