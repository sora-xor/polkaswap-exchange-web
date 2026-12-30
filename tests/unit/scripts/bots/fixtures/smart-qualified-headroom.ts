/** Matched receipt reconstruction for delayed orders with a 25 bp realized haircut.
 * Select only divergent outcomes from the scored grants. No date or receipt is a trading input.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { executionResult } from '../../../../../scripts/bots/smart-execution';
import { GrantHistory } from '../../../../../scripts/bots/smart-latency-history';
import type { OpportunityEvent } from '../../../../../scripts/bots/smart-opportunity-rule';
import { withQualifiedLedger } from '../../../../../scripts/bots/smart-qualified-ledger';
import { withUnwindLedger } from '../../../../../scripts/bots/smart-unwind-ledger';
import {
  boundedMarket,
  calendar,
  HOURS,
  PRIOR,
  validationCandidate,
  xor,
} from '../../../../../scripts/bots/smart-validation-replay';
import { comparisonPanels, smartTenForwardObservation } from '../../../../../scripts/bots/super-smart-compare';
import { launchReview } from '../../../../../scripts/bots/super-smart-forward';

const scenario = 'delayHeadroom';
const panels = comparisonPanels('smart-ten-forward');
const rates = { ...smartTenForwardObservation().fees, slippagePercent: '0.5' };
const strategy = validationCandidate('smart-v22');
const grants = (arm: 'screen' | 'qualified') => {
  const folder = arm === 'screen' ? 'unwind' : 'qualified';
  const rows = readFileSync('docs/reports/smart-' + folder + '/' + arm + '/grants.csv', 'utf8')
    .trimEnd()
    .split('\n')
    .slice(1)
    .map((line) => line.split(','))
    .filter((r) => r[3] === scenario && r[4] === arm);
  assert.equal(rows.length, 177);
  return rows;
};
const baseline = grants('screen'),
  treatment = grants('qualified');
const changed = baseline.flatMap((r, i) => {
  const current = treatment[i];
  assert.deepEqual(r.slice(0, 4), current.slice(0, 4));
  assert.equal(r[5], current[5]);
  if (r.slice(6).join() === current.slice(6).join()) return [];
  const [startUtc, panel, phase] = r;
  assert(panel === 'older' || panel === 'recent');
  return [{ startUtc, panel: panel as 'older' | 'recent', phase: Number(phase), screen: r[6], qualified: current[6] }];
});
type Run = Parameters<Parameters<typeof withQualifiedLedger>[0]>[0];
const replay = (run: Run, arm: 'screen' | 'qualified') =>
  changed.map((change) => {
    const { panel, startUtc } = change;
    const m = panels[panel];
    const h = new GrantHistory();
    for (const { index, phase } of calendar(m)) {
      const startMs = m.timestamps[index];
      if (phase !== change.phase || startMs > Date.parse(startUtc)) continue;
      const check = launchReview(boundedMarket(m, index - PRIOR, index + 1), strategy, rates);
      if (check.rejection !== undefined) continue;
      const state = h.open(panel, phase, scenario, startMs);
      const events: OpportunityEvent[] = [];
      const result = run(
        boundedMarket(m, index - PRIOR, index + HOURS),
        strategy,
        PRIOR,
        PRIOR + HOURS,
        rates,
        undefined,
        {
          production: { grantHours: HOURS, quoteMinute: 0, inclusionMinutes: 60 },
          fillSlippageBps: 25n,
          exitDepthPercent: 100n,
          impactLimit: BigInt(check.impactLimit),
          opportunity: true,
          conservativeMarks: true,
          bidObservations: state.history,
          observeOpportunity: (e) => {
            if (e.action === 'submit') events.push(e);
          },
        }
      );
      state.close(result);
      if (startMs === Date.parse(startUtc)) {
        const cashXor = xor(executionResult(result).cash);
        assert.equal(cashXor, change[arm]);
        return {
          arm,
          startUtc,
          history: state.history,
          events,
          fills: result.fills,
          failed: result.failedFills,
          cashXor,
        };
      }
    }
    throw Error('Missing changed start');
  });
const screen = withUnwindLedger((run) => replay(run, 'screen'), 'screen');
const qualified = withQualifiedLedger((run) => replay(run, 'qualified'), 'qualified');
assert(changed.length > 0);
process.stdout.write(JSON.stringify({ scenario, screen, qualified }, null, 2) + '\n');
