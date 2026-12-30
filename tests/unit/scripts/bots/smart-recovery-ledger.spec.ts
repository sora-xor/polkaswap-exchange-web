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
import { recoverySources, recoveryStudy, verifyRecoveryControls } from '../../../../scripts/bots/smart-recovery-ledger';
import { units, validationCandidate } from '../../../../scripts/bots/smart-validation-replay';
import { resilientPrincipal } from '@/features/bot-trading/resilient-order';
import { superSmartBase } from '@/features/bot-trading/quote-target';
import { comparisonPanels } from '../../../../scripts/bots/super-smart-compare';
import type { RecoveryForecast } from '../../../../scripts/bots/smart-recovery-rule';
import type { stressLifecycle } from '../../../../scripts/bots/smart-recovery-lifecycle';
import { recoveryChecks, type InventoryRow } from '../../../../scripts/bots/smart-recovery-checks';

type Trace = Parameters<typeof cashFlows>[0] & {
  arm: 'recovery' | 'control';
  panel: 'older' | 'recent';
  startMs: number;
  scenario: string;
  events: (ContinuationEvent & { recovery?: RecoveryForecast })[];
};
type Audit = ReturnType<ReturnType<typeof withOpportunityAudit>['audit']>;
describe('recovery inventory ledger', () => {
  const folder = 'docs/reports/smart-recovery/';
  const csv = readFileSync(folder + 'grants.csv', 'utf8');

  it('requires pinned sources, unchanged controls and a fresh directory', () => {
    expect(JSON.parse(readFileSync(folder + 'summary.json', 'utf8')).files).toMatchObject(recoverySources());
    const prior = readFileSync('docs/reports/smart-opening/grants.csv', 'utf8').replaceAll(
      ',opening,',
      ',opportunity,'
    );
    const trapped = readFileSync('docs/reports/smart-trapped/grants.csv', 'utf8').replaceAll(
      ',trapped,',
      ',opportunity,'
    );
    verifyRecoveryControls(csv, trapped, prior);
    expect(() => verifyRecoveryControls(csv, trapped.replace(',opportunity,', ',edited,'), prior)).toThrow();
    expect(() => verifyRecoveryControls(csv.replace(',control,', ',edited,'), trapped, prior)).toThrow();
    const dir = mkdtempSync(join(tmpdir(), 'smart-recovery-test-'));
    try {
      expect(() => recoveryStudy(dir)).toThrow(/EEXIST/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('isolates the initial quote from subsequent books, sell depth, failure and inclusion time', () => {
    expect(
      execFileSync(
        process.execPath,
        ['--import', 'tsx', 'tests/unit/scripts/bots/fixtures/smart-recovery-causality.ts'],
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
          assert(e.recovery.alternatives.some((a) => a.input === e.input));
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
    const checks = recoveryChecks(inventory, csv, opening);
    assert.deepEqual(checks, JSON.parse(readFileSync(folder + 'checks.json', 'utf8')));
    for (const { daily, opening, recovery } of checks.results) {
      for (const row of [opening, recovery]) {
        assert(row.filled + row.feeOnly + row.idle <= (daily ? 117 : 10));
        assert(row.feeOnly <= row.failedBuys && row.open <= row.positions);
      }
    }
  });
  it('reconciles all nine interventions with the original start, outcome and attention state', () => {
    const rows: ReturnType<typeof stressLifecycle> = JSON.parse(readFileSync(folder + 'lifecycle.json', 'utf8'));
    const base = csv
      .trimEnd()
      .split('\n')
      .map((s) => s.split(','))
      .filter((r) => r[2] === '0' && r[3] === 'direct');
    assert.equal(rows.length, 504);
    assert.equal(new Set(rows.map((r) => [r.startUtc, r.arm, r.side, r.scenario].join())).size, rows.length);
    for (const r of rows) {
      const normal = base.find((g) => g[0] === r.startUtc && g[4] === r.arm);
      assert(normal);
      assert.equal(r.review, normal[5]);
      if (!r.targetMs || r.scenario === 'normal') {
        assert.deepEqual(
          [r.cashXor, r.markedXor, r.fills, r.failed, r.open, r.drawdownBps],
          [normal[6], normal[7], Number(normal[10]), Number(normal[13]), normal[12] === 'true', Number(normal[9])]
        );
        continue;
      }
      if (r.pending) {
        assert(r.attention);
        assert.deepEqual([r.cashXor, r.markedXor, r.open, r.drawdownBps], [null, null, null, null]);
      }
      if (r.unbroadcast || r.pending) {
        assert(r.attention);
        assert.equal(r.failed, 0);
        assert.equal(r.fills, r.side === 'buy' ? 0 : 1);
        if (r.side === 'buy') assert.equal(r.chargedFeesXor, '0');
      }
      if (r.timedOut) assert(r.attention);
    }
  });
});

it('reconstructs the lost sale capacity on the same March hours from the two settled DAI balances', () => {
  const market = comparisonPanels('smart-ten-forward').older;
  const march = (arm: string): Trace => {
    const rows: Trace[] = JSON.parse(readFileSync('docs/reports/smart-' + arm + '/fills.json', 'utf8'));
    const r = rows.find((t) => t.scenario === 'delayHalf' && t.arm === arm && t.startMs === Date.UTC(2026, 2, 22, 1));
    assert(r && r.fills.length === 1 && r.fills[0].side === 'buy' && r.failed.length === 2);
    return r;
  };
  const old = march('opening'),
    now = march('recovery');
  assert.deepEqual(
    now.failed.map((r) => r.timestamp),
    old.failed.map((r) => r.timestamp)
  );
  const start = market.timestamps.indexOf(old.failed[0].timestamp);
  const end = market.timestamps.indexOf(old.startMs) + 336;
  assert(start >= 0 && end - start === 227);
  const books = market.tokenReserves.slice(start, end).map((t) => t / 2n);
  const reserve = books.reduce((a, b) => (a < b ? a : b));
  assert.equal(reserve, units('94.452303037759060675'));
  const required = (trace: Trace) => 19n * units(trace.fills[0].output);
  assert.equal(required(old), units('98.736305906497875549'));
  assert.equal(required(now), units('93.101399061179529058'));
  assert.deepEqual(
    [old, now].map((t) => books.filter((x) => x < required(t)).length),
    [5, 0]
  );
});
