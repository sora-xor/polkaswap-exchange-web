/** Verify trapped risk inputs, causality, receipts and the independent audit branches. */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { cashFlows } from '../../../../scripts/bots/smart-cadence-audit';
import type { ContinuationEvent } from '../../../../scripts/bots/smart-continuation-rule';
import type { withOpportunityAudit } from '../../../../scripts/bots/smart-opportunity-audit';
import { trappedSources, trappedStudy, verifyTrappedControls } from '../../../../scripts/bots/smart-trapped-ledger';
import { units, validationCandidate } from '../../../../scripts/bots/smart-validation-replay';
import { resilientPrincipal } from '@/features/bot-trading/resilient-order';
import { superSmartBase } from '@/features/bot-trading/quote-target';
import { comparisonPanels, smartTenForwardObservation } from '../../../../scripts/bots/super-smart-compare';
import { durationCap, projectTraps, recoveryBook } from '../../../../scripts/bots/smart-trapped-model';

type Trace = Parameters<typeof cashFlows>[0] & {
  arm: 'trapped' | 'control';
  panel: 'older' | 'recent';
  startMs: number;
  scenario: string;
  events: ContinuationEvent[];
};
type Audit = ReturnType<ReturnType<typeof withOpportunityAudit>['audit']>;
describe('trapped inventory ledger', () => {
  const folder = 'docs/reports/smart-trapped/';
  const csv = readFileSync(folder + 'grants.csv', 'utf8');

  it('requires pinned sources, unchanged controls and a fresh directory', () => {
    expect(JSON.parse(readFileSync(folder + 'summary.json', 'utf8')).files).toMatchObject(trappedSources());
    const prior = readFileSync('docs/reports/smart-opening/grants.csv', 'utf8').replaceAll(
      ',opening,',
      ',opportunity,'
    );
    verifyTrappedControls(csv, prior);
    expect(() => verifyTrappedControls(csv, prior.replace(',opportunity,', ',edited,'))).toThrow();
    expect(() => verifyTrappedControls(csv.replace(',control,', ',edited,'), prior)).toThrow();
    const dir = mkdtempSync(join(tmpdir(), 'smart-trapped-test-'));
    try {
      expect(() => trappedStudy(dir)).toThrow(/EEXIST/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('isolates the initial quote from subsequent books, sell depth, failure and inclusion time', () => {
    expect(
      execFileSync(
        process.execPath,
        ['--import', 'tsx', 'tests/unit/scripts/bots/fixtures/smart-trapped-causality.ts'],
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

it('reconstructs the forecast from exactly 168 closed books at each previous opening ceiling', () => {
  const panels = comparisonPanels('smart-ten-forward');
  const rates = smartTenForwardObservation().fees;
  const direct = (arm: string): Trace[] =>
    JSON.parse(readFileSync('docs/reports/smart-' + arm + '/fills.json', 'utf8')).filter(
      (t: { scenario: string; arm: string }) => t.scenario === 'direct' && t.arm === arm
    );
  const now = direct('trapped');
  const prior = direct('opening');
  let changed = 0;
  assert.equal(prior.length, 10);
  assert.equal(now.length, prior.length);
  for (const [index, trace] of now.entries()) {
    const opening = prior[index].events[0];
    const event = trace.events[0];
    assert.equal(event.at, opening.at);
    const market = panels[trace.panel];
    const at = market.timestamps.indexOf(event.at);
    assert(at >= 167);
    const preferred = BigInt(opening.input);
    const book = {
      x: market.xorReserves[at],
      t: market.tokenReserves[at],
      base: superSmartBase(units(validationCandidate('smart-v22').amount)),
      preferred,
      available: units('2'),
      reference: { price36: market.closeUnits[at], bufferPercent: 0n },
      costs: {
        buyFee: units(rates.networkFeeXor),
        sellFee: units(rates.sellNetworkFeeXor),
        buyRate: units(rates.swapFeePercent),
        sellRate: units(rates.sellSwapFeePercent),
        slip: units('0.5'),
      },
    };
    const expected = projectTraps(
      recoveryBook(book, preferred),
      market.xorReserves.slice(at - 167, at + 1),
      market.tokenReserves.slice(at - 167, at + 1)
    );
    assert('trap' in event);
    assert.deepEqual(event.trap, expected);
    const cap = durationCap(units('1.28') - book.costs.buyFee, book.costs.sellFee, expected);
    assert(BigInt(event.input) <= cap && BigInt(event.input) <= preferred);
    if (cap < preferred) changed++;
    else assert.equal(event.input, opening.input);
  }
  assert.equal(changed, 5);
});
