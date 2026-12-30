/** Hypothetical receipt histories, independently crossed with the settlement stress. No live data. */
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import { withTempoLedger } from './smart-tempo-ledger';
import type { TempoOffer, TempoReceipt } from './smart-tempo-rule';
import { executionResult } from './smart-execution';
import { executionMetrics } from './smart-execution-metrics';
import {
  boundedMarket,
  calendar,
  CASH,
  panelDigest,
  PRIOR,
  HOUR,
  HOURS,
  validationCandidate,
} from './smart-validation-replay';
import { comparisonPanels, smartTenForwardObservation } from './super-smart-compare';
import { launchReview } from './super-smart-forward';

/** A day of external observations. Finish reporting strictly before launch even at the slowest setting. */
export function syntheticReceipts(start: number, minutes: number): TempoReceipt[] {
  assert(
    Number.isSafeInteger(start) && start >= 26 * HOUR && Number.isInteger(minutes) && minutes >= 0 && minutes <= 60
  );
  return Array.from({ length: 24 }, (_, i) => {
    const quotedAt = start - (26 - i) * HOUR;
    const includedAt = quotedAt + minutes * 60000;
    return { quotedAt, includedAt, knownAt: includedAt + HOUR };
  });
}

/** Isolate the effect of a prior speed signal, including the cost of a wrong signal at both depths. */
export function speedStress() {
  const { older, recent } = comparisonPanels('smart-ten-forward');
  assert.equal(panelDigest(older), '25d017c90a6998335896b8b2acfa2b40ff790da020edf5168f8ec0895602e9e9');
  assert.equal(panelDigest(recent), '15ab7fd830e7f29d67e2fa70ba7b3305a7686d11933121d7d2d7927db3510dcd');
  const rates = { ...smartTenForwardObservation().fees, slippagePercent: '0.5' };
  const strategy = validationCandidate('smart-v22');
  const launches = Object.entries({ older, recent }).flatMap(([panel, m]) =>
    calendar(m).map(({ index, phase }) => ({
      panel,
      phase,
      startMs: m.timestamps[index],
      window: boundedMarket(m, index - PRIOR, index + HOURS),
      check: launchReview(boundedMarket(m, index - PRIOR, index + 1), strategy, rates),
    }))
  );
  assert.equal(launches.length, 177);
  const priorMinutes = [null, 0, 15, 30, 45, 60] as const;
  const scenarios = ['direct', 'delay', 'delayHalf'] as const;
  return withTempoLedger((run) => {
    const rows = launches.flatMap(({ window, check, panel, phase, startMs }) => {
      const launch = { panel, phase, startMs, review: check.rejection ?? 'accepted' };
      const histories = priorMinutes.map((minutes) => (minutes === null ? [] : syntheticReceipts(startMs, minutes)));
      const batch = scenarios.map((scenario) =>
        histories.map((tempoReceipts) => {
          let first: TempoOffer | undefined;
          if (check.rejection !== undefined) return { first, result: CASH, failedFirst: false, filledFirst: false };
          const r = run(window, strategy, PRIOR, PRIOR + HOURS, rates, undefined, {
            production: { grantHours: HOURS, quoteMinute: 0, inclusionMinutes: scenario === 'direct' ? 0 : 60 },
            fillSlippageBps: 50n,
            exitDepthPercent: scenario === 'delayHalf' ? 50n : 100n,
            impactLimit: BigInt(check.impactLimit),
            opportunity: true,
            conservativeMarks: true,
            tempoReceipts,
            observePatience: (e) => {
              if (e.action === 'opening' && e.admitted) first ??= e;
            },
          });
          const match = (f: { side: string; quotedAt?: number }) =>
            f.side === 'buy' && first !== undefined && f.quotedAt === first.at;
          const failedFirst = !!r.failedFills?.some(match);
          const filledFirst = r.fills.some(match);
          assert(!(filledFirst && failedFirst));
          return { first, result: executionResult(r), failedFirst, filledFirst };
        })
      );
      return scenarios.flatMap((scenario, i) =>
        priorMinutes.map((minutes, j) => {
          const { first, result, failedFirst, filledFirst } = batch[i][j];
          assert.deepEqual(first, batch[0][j].first, 'Future settlement changed a bid');
          const cold = batch[i][0];
          const changed = first?.at !== cold.first?.at || first?.input !== cold.first?.input;
          return {
            ...launch,
            minutes,
            scenario,
            baseline: cold.result,
            candidate: result,
            changed,
            failedFirst,
            filledFirst,
            submitted: !!first,
          };
        })
      );
    });
    const summarize = (subset: typeof rows) => ({
      ...executionMetrics(subset),
      submitted: subset.filter((r) => r.submitted).length,
      changed: subset.filter((r) => r.changed).length,
      failedFirst: subset.filter((r) => r.failedFirst).length,
      filledFirst: subset.filter((r) => r.filledFirst).length,
    });
    return scenarios.flatMap((scenario) =>
      priorMinutes.map((minutes) => {
        const group = rows.filter((r) => r.scenario === scenario && r.minutes === minutes);
        return { scenario, minutes, primary: summarize(group.filter((r) => !r.phase)), daily: summarize(group) };
      })
    );
  });
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  assert.equal(process.argv.length, 2);
  process.stdout.write(JSON.stringify(speedStress(), null, 2) + '\n');
}
