/** Verify recovery risk inputs, causality, receipts and the independent audit branches. */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { cashFlows } from '../../../../scripts/bots/smart-cadence-audit';
import type { ContinuationEvent } from '../../../../scripts/bots/smart-continuation-rule';
import type { withOpportunityAudit } from '../../../../scripts/bots/smart-opportunity-audit';
import {
  timingChecks,
  timingSources,
  timingStudy,
  verifyTimingControls,
} from '../../../../scripts/bots/smart-timing-ledger';
import { units, validationCandidate } from '../../../../scripts/bots/smart-validation-replay';
import { resilientPrincipal } from '@/features/bot-trading/resilient-order';
import { superSmartBase } from '@/features/bot-trading/quote-target';

import type { timingOrder } from '../../../../scripts/bots/smart-timing-rule';
type RecoveryForecast = ReturnType<typeof timingOrder>['forecast'];

import { timingCriteria, timingParticipation } from '../../../../scripts/bots/smart-timing-comparison';
import { type InventoryRow } from '../../../../scripts/bots/smart-recovery-checks';

type Trace = Parameters<typeof cashFlows>[0] & {
  arm: 'timing' | 'control';
  panel: 'older' | 'recent';
  startMs: number;
  scenario: string;
  events: (ContinuationEvent & { recovery?: RecoveryForecast })[];
};
type Audit = ReturnType<ReturnType<typeof withOpportunityAudit>['audit']>;
describe('timing inventory ledger', () => {
  const folder = 'docs/reports/smart-timing/';
  const csv = readFileSync(folder + 'grants.csv', 'utf8');

  it('requires pinned sources, unchanged controls and a fresh directory', () => {
    expect(JSON.parse(readFileSync(folder + 'summary.json', 'utf8')).files).toMatchObject(timingSources());
    const prior = readFileSync('docs/reports/smart-opening/grants.csv', 'utf8').replaceAll(
      ',opening,',
      ',opportunity,'
    );
    const anchor = readFileSync('docs/reports/smart-anchor/grants.csv', 'utf8').replaceAll(',anchor,', ',opportunity,');
    verifyTimingControls(csv, anchor, prior);
    expect(() => verifyTimingControls(csv, anchor.replace(',opportunity,', ',edited,'), prior)).toThrow();
    expect(() => verifyTimingControls(csv.replace(',control,', ',edited,'), anchor, prior)).toThrow();
    const dir = mkdtempSync(join(tmpdir(), 'smart-timing-test-'));
    try {
      expect(() => timingStudy(dir)).toThrow(/EEXIST/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('isolates the initial quote from subsequent books, sell depth, failure and inclusion time', () => {
    expect(
      execFileSync(
        process.execPath,
        ['--import', 'tsx', 'tests/unit/scripts/bots/fixtures/smart-timing-causality.ts'],
        { encoding: 'utf8' }
      )
    ).toBe('');
  }, 180000);

  it('pairs every submitted term with its receipt and rebuilds spendable cash independently', () => {
    const traces: Trace[] = JSON.parse(readFileSync(folder + 'fills.json', 'utf8'));
    const audit: Audit = JSON.parse(readFileSync(folder + 'audit.json', 'utf8'));
    const base = superSmartBase(units(validationCandidate('smart-v22').amount));
    const rows = csv
      .trimEnd()
      .split('\n')
      .map((r) => r.split(','))
      .filter((r) => r[2] === '0');
    assert.equal(traces.length, 240);
    let count = 0;
    for (const t of traces) {
      const selected = rows.filter((r) => Date.parse(r[0]) === t.startMs && r[3] === t.scenario && r[4] === t.arm);
      assert.equal(selected.length, 1);
      const row = selected[0];
      assert.equal(cashFlows(t).cash, units(row[6]));
      if (t.arm === 'control') continue;
      const receipts = [...t.fills, ...t.failed].sort((a, b) => a.timestamp - b.timestamp);
      assert.equal(receipts.length, t.events.length);
      for (const [i, e] of t.events.entries()) {
        const r = receipts[i];
        assert.deepEqual(
          [e.action, e.settled, e.side, e.at, BigInt(e.fee)],
          ['submit', i, r.side, r.quotedAt, units(r.fee)]
        );
        if (e.side === 'buy') {
          assert(e.recovery && !e.recovery.veto);
          const f = e.recovery;
          assert(f.eligible.includes(e.input));
          assert(
            f.starts.length === f.origins && f.starts.every((s, i) => s >= 23 && s < 502 && (!i || s < f.starts[i - 1]))
          );
          assert.deepEqual(
            f.assessments.map((a) => a.input),
            f.alternatives.map((a) => a.input)
          );
          for (const a of f.assessments) {
            assert.equal(a.capacity, BigInt(a.input) <= BigInt(f.cap));
            const expected =
              BigInt(a.fastValue) * (BigInt(f.totalMass) - BigInt(f.lagMass)) + BigInt(a.slowValue) * BigInt(f.lagMass);
            assert.equal(expected, BigInt(a.edge));
            assert.equal(a.wait, !!a.stale && expected <= 0n);
            assert.equal(f.eligible.includes(a.input), a.capacity && a.supported && !a.wait);
          }
          assert.equal(BigInt(e.recovery.totalMass), BigInt(i + 1) * 3600000n);
          const seen = receipts.slice(0, i).reduce((n, receipt) => n + receipt.timestamp - receipt.quotedAt!, 0);
          assert.equal(BigInt(e.recovery.lagMass), BigInt(seen) + 1800000n);
          assert(e.preferred && BigInt(e.input) <= BigInt(e.preferred));
          assert(resilientPrincipal(BigInt(e.input), base, undefined, 'smart-v22'));
        } else assert(e.originalTarget && BigInt(e.minimum) >= BigInt(e.originalTarget));
        if ('output' in r) {
          assert.equal(units(r.input), BigInt(e.input));
          assert(units(r.output) >= BigInt(e.minimum));
        }
        if (!e.score) continue;
        const a = audit[count++];
        assert.deepEqual([a.startMs, a.scenario, a.at, a.action], [t.startMs, t.scenario, e.at, 'submit']);
        const { submit, wait } = a;
        assert.equal(wait.receipt, 'none');
        assert.equal(submit.receipt, 'output' in r ? 'filled' : 'failed');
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
        assert.equal(units(a.missedCashXor), units(submit.cashXor) - units(wait.cashXor));
        assert.equal(units(a.missedMarkedXor), units(submit.markedXor) - units(wait.markedXor));
      }
    }
    assert(count > 0 && count === audit.length);
  });

  it('recomputes the supplemental gates from the archived inventory and charges fee-only attempts', () => {
    const [head, ...rows] = readFileSync(folder + 'inventory.csv', 'utf8')
      .trimEnd()
      .split('\n');
    const keys = head.split(',').slice(4);
    const inventory = rows.map((line) => {
      const [startUtc, phase, scenario, arm, ...values] = line.split(',');
      const metrics = Object.fromEntries(keys.map((k, i) => [k, Number(values[i])])) as InventoryRow['metrics'];
      return { startUtc, phase: Number(phase), scenario, arm, metrics };
    });
    const opening = readFileSync('docs/reports/smart-opening/grants.csv', 'utf8');
    const checks = timingChecks(inventory, csv, opening);
    const participation = timingParticipation(csv, inventory);
    assert.deepEqual(participation, JSON.parse(readFileSync(folder + 'participation.json', 'utf8')));
    assert.deepEqual(timingCriteria(participation), JSON.parse(readFileSync(folder + 'comparison.json', 'utf8')));
    assert.deepEqual(checks, JSON.parse(readFileSync(folder + 'checks.json', 'utf8')));
    for (const { daily, opening, timing } of checks.results) {
      for (const row of [opening, timing]) {
        assert(row.filled + row.feeOnly + row.idle <= (daily ? 117 : 10));
        assert(row.feeOnly <= row.failedBuys && row.open <= row.positions);
      }
    }
  });
});
