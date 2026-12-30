/** Diagnostic only. Compare policies without transferring receipts between policies. */
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import { GrantHistory } from './smart-latency-history';
import { withReplacementLedger } from './smart-replacement-ledger';
import { withUnwindLedger } from './smart-unwind-ledger';
import { executionResult } from './smart-execution';
import { executionMetrics } from './smart-execution-metrics';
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

/** Repeat the same experiment for both policies on independent histories. */
export function replacementSwitch() {
  const { older, recent } = comparisonPanels('smart-ten-forward');
  assert.equal(recent.timestamps.at(-1), Date.UTC(2026, 11, 16, 6));
  assert.equal(panelDigest(older), '25d017c90a6998335896b8b2acfa2b40ff790da020edf5168f8ec0895602e9e9');
  assert.equal(panelDigest(recent), '15ab7fd830e7f29d67e2fa70ba7b3305a7686d11933121d7d2d7927db3510dcd');
  const rates = { ...smartTenForwardObservation().fees, slippagePercent: '0.5' };
  const strategy = validationCandidate('smart-v22');
  const launches = Object.entries({ older, recent }).flatMap(([panel, m]) =>
    calendar(m).map(({ index, phase }) => ({
      panel,
      phase,
      startMs: m.timestamps[index],
      market: boundedMarket(m, index - PRIOR, index + HOURS),
      check: launchReview(boundedMarket(m, index - PRIOR, index + 1), strategy, rates),
    }))
  );
  assert.equal(launches.length, 177);
  const scenarios = ['direct', 'delay', 'delayHalf', 'fastFirst', 'slowFirst'] as const;
  return withUnwindLedger(
    (prior) =>
      withReplacementLedger(
        (run) =>
          scenarios.map((scenario) => {
            const histories = { screen: new GrantHistory(), replacement: new GrantHistory() };
            const counts = new Map<string, number>();
            const rows = launches.map(({ market, check, panel, phase, startMs }) => {
              const key = [panel, phase].join();
              const index = counts.get(key) ?? 0;
              counts.set(key, index + 1);
              const slow =
                scenario === 'fastFirst'
                  ? index % 2 === 1
                  : scenario === 'slowFirst'
                    ? index % 2 === 0
                    : scenario !== 'direct';
              const replay = (candidate: boolean) => {
                if (check.rejection !== undefined) return CASH;
                const state = (candidate ? histories.replacement : histories.screen).open(
                  panel,
                  phase,
                  scenario,
                  startMs
                );
                const result = (candidate ? run : prior)(market, strategy, PRIOR, PRIOR + HOURS, rates, undefined, {
                  production: { grantHours: HOURS, quoteMinute: 0, inclusionMinutes: slow ? 60 : 0 },
                  fillSlippageBps: 50n,
                  exitDepthPercent: scenario === 'delayHalf' ? 50n : 100n,
                  impactLimit: BigInt(check.impactLimit),
                  opportunity: true,
                  conservativeMarks: true,
                  bidObservations: state.history,
                });
                state.close(result);
                return executionResult(result);
              };
              return {
                panel,
                phase,
                startMs,
                review: check.rejection ?? 'accepted',
                baseline: replay(false),
                candidate: replay(true),
              };
            });
            return { scenario, primary: executionMetrics(rows.filter((r) => !r.phase)), daily: executionMetrics(rows) };
          }),
        'replacement'
      ),
    'screen'
  );
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  assert.equal(process.argv.length, 2);
  process.stdout.write(JSON.stringify(replacementSwitch(), null, 2) + '\n');
}
