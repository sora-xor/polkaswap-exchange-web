/** Verify opening risk inputs, causality, receipts and the independent audit branches. */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { lossStudy } from '../../../../scripts/bots/smart-opening-loss-study';
import { comparisonPanels, smartTenForwardObservation } from '../../../../scripts/bots/super-smart-compare';
import { guardedRegime } from '@/features/bot-trading/guarded-order';
import { cashFlows, quotedCredit } from '../../../../scripts/bots/smart-cadence-audit';
import type { ContinuationEvent } from '../../../../scripts/bots/smart-continuation-rule';
import type { withOpportunityAudit } from '../../../../scripts/bots/smart-opportunity-audit';
import { openingSources, openingStudy, verifyOpeningControls } from '../../../../scripts/bots/smart-opening-ledger';
import { units, validationCandidate } from '../../../../scripts/bots/smart-validation-replay';
import { resilientPrincipal } from '@/features/bot-trading/resilient-order';
import { superSmartBase } from '@/features/bot-trading/quote-target';

type Trace = Parameters<typeof cashFlows>[0] & {
  arm: 'opening' | 'control';
  panel: 'older' | 'recent';
  startMs: number;
  scenario: string;
  events: ContinuationEvent[];
};
type Audit = ReturnType<ReturnType<typeof withOpportunityAudit>['audit']>;
describe.each(['', 'loss/'])('opening inventory ledger %s', (variant) => {
  const folder = 'docs/reports/smart-opening/' + variant;
  const csv = readFileSync(folder + 'grants.csv', 'utf8');

  it('requires pinned sources, unchanged controls and a fresh directory', () => {
    expect(JSON.parse(readFileSync(folder + 'summary.json', 'utf8')).files).toMatchObject(openingSources());
    verifyOpeningControls(csv);
    expect(() => verifyOpeningControls(csv.replace(',control,', ',edited,'))).toThrow();
    const dir = mkdtempSync(join(tmpdir(), 'smart-opening-test-'));
    try {
      expect(() => (variant ? lossStudy(dir) : openingStudy(dir))).toThrow(/EEXIST/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('isolates the initial quote from subsequent books, sell depth, failure and inclusion time', () => {
    expect(
      execFileSync(
        process.execPath,
        ['--import', 'tsx', 'tests/unit/scripts/bots/fixtures/smart-opening-causality.ts', variant],
        { encoding: 'utf8' }
      )
    ).toBe('');
  }, 60000);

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
});

it('reconstructs the missed March risk and distinguishes resized trades from abstentions', () => {
  const panels = comparisonPanels('smart-ten-forward');
  const rates = smartTenForwardObservation().fees;
  const root = 'docs/reports/smart-opening/';
  const direct = (dir: string): Trace[] =>
    JSON.parse(readFileSync(root + dir + 'fills.json', 'utf8')).filter(
      (t: Trace) => t.arm === 'opening' && t.scenario === 'direct'
    );
  const primary = direct('');
  const secondary = direct('loss/');
  let skipped = 0,
    changed = 0;
  for (const [i, t] of primary.entries()) {
    assert.equal(t.startMs, secondary[i].startMs);
    const market = panels[t.panel];
    const e = t.events[0];
    const at = market.timestamps.indexOf(e.at);
    const regime = guardedRegime(market.closeUnits.slice(at - 49, at + 1));
    const shock = regime.tailBps > regime.delayBps ? regime.tailBps : regime.delayBps;
    const x = market.xorReserves[at],
      y = market.tokenReserves[at];
    const stressLoss = (event: ContinuationEvent) => {
      const principal = BigInt(event.input);
      const signed = quotedCredit('buy', principal, x, y, units(rates.swapFeePercent), 50n);
      assert.equal(signed, BigInt(event.minimum));
      const proceeds = quotedCredit(
        'sell',
        signed,
        ((x / 2n) * (10000n - shock)) / 10000n,
        y / 2n,
        units(rates.sellSwapFeePercent),
        50n
      );
      return principal + BigInt(event.fee) + 2n * units(rates.sellNetworkFeeXor) - proceeds;
    };
    const loss = stressLoss(e);
    const adjusted = secondary[i].events[0];
    if (!i) assert.equal(loss, units('0.455500963478537824'));
    if (!adjusted) {
      assert(loss > units('0.478'));
      skipped++;
      continue;
    }
    assert.equal(e.at, adjusted.at);
    assert(stressLoss(adjusted) <= units('0.478'));
    if (e.input !== adjusted.input) {
      assert(loss > units('0.478') && BigInt(adjusted.input) < BigInt(e.input));
      changed++;
    }
  }
  assert.deepEqual([primary.length, changed, skipped], [10, 1, 5]);
});
