/** Post-score checks only. Run with node --import tsx scripts/bots/smart-patience-sensitivity.ts > NEW_FILE */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { withPatienceLedger } from './smart-patience-ledger';
import { executionResult } from './smart-execution';
import { executionMetrics } from './smart-execution-metrics';
import type { OpportunityReplay } from './smart-opportunity-ledger';
import {
  boundedMarket,
  calendar,
  CASH,
  panelDigest,
  PRIOR,
  HOURS,
  validationCandidate,
} from './smart-validation-replay';
import { comparisonPanels, smartTenForwardObservation } from './super-smart-compare';
import { launchReview } from './super-smart-forward';

/** All integral settlement haircuts inside the unchanged signed 50 bp band, with and without half sale liquidity. */
export function settlementGrid() {
  return [100, 50].flatMap((depth) => Array.from({ length: 51 }, (_, haircut) => ({ depth, haircut })));
}

/** Keep clocks and admission identical to the main replay. No price from a scenario informs a different replay. */
export function settlementSensitivity() {
  const { older, recent } = comparisonPanels('smart-ten-forward');
  assert.equal(panelDigest(older), '25d017c90a6998335896b8b2acfa2b40ff790da020edf5168f8ec0895602e9e9');
  assert.equal(panelDigest(recent), '15ab7fd830e7f29d67e2fa70ba7b3305a7686d11933121d7d2d7927db3510dcd');
  const rates = { ...smartTenForwardObservation().fees, slippagePercent: '0.5' };
  const strategy = validationCandidate('smart-v22');
  const launches = Object.entries({ older, recent }).flatMap(([panel, m]) =>
    calendar(m)
      .filter((g) => !g.phase)
      .map(({ index, phase }) => ({
        panel,
        phase,
        startMs: m.timestamps[index],
        window: boundedMarket(m, index - PRIOR, index + HOURS),
        check: launchReview(boundedMarket(m, index - PRIOR, index + 1), strategy, rates),
      }))
  );
  assert.equal(launches.length, 14);
  const summary = JSON.parse(readFileSync('docs/reports/smart-patience/summary.json', 'utf8'));
  return withPatienceLedger((run, native) =>
    settlementGrid().map(({ depth, haircut }) => {
      const results = launches.map(({ window, check, panel, phase, startMs }) => {
        const simulate = (engine: OpportunityReplay) => {
          if (check.rejection !== undefined) return CASH;
          return executionResult(
            engine(window, strategy, PRIOR, PRIOR + HOURS, rates, undefined, {
              production: { grantHours: HOURS, quoteMinute: 0, inclusionMinutes: 60 },
              fillSlippageBps: BigInt(haircut),
              exitDepthPercent: BigInt(depth),
              impactLimit: BigInt(check.impactLimit),
              opportunity: true,
              conservativeMarks: true,
            })
          );
        };
        return {
          panel,
          phase,
          startMs,
          review: check.rejection ?? 'accepted',
          baseline: simulate(native),
          candidate: simulate(run),
        };
      });
      const metrics = executionMetrics(results);
      const scenario =
        haircut === 50
          ? depth === 100
            ? 'delay'
            : 'delayHalf'
          : depth === 100 && haircut === 25
            ? 'delayHeadroom'
            : undefined;
      if (scenario) {
        assert.deepEqual(metrics.baseline, summary.nativeNow.scenarios[scenario].primary.candidate);
        assert.deepEqual(metrics.candidate, summary.patience.scenarios[scenario].primary.candidate);
      }
      return { depth, haircut, ...metrics };
    })
  );
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  assert.equal(process.argv.length, 2);
  process.stdout.write(JSON.stringify(settlementSensitivity(), null, 2) + '\n');
}
