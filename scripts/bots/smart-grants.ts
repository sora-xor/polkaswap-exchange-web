/**
 * Offline replay of 14-day Smart grants. Shorter scores keep the original
 * expiry. Use --latest for the recorded quarter hours, --daily for historical
 * stress scenarios or --hourly for all direct starts. Add --exit-depth=10,14
 * to the hourly run to compare the same starts at selected sale depths.
 * The default cohort is v20–v22. To replay a prior cohort add --eleven,
 * --twelve, --thirteen, --fourteen, --fifteen, --sixteen, --seventeen,
 * --eighteen, --nineteen, --twenty or --twenty-one.
 * No signing or RPC.
 */
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import { prefixSums, replayQuantCandidate, type QuantProductionClock } from '@/features/bot-trading/quant-loop';
import { defaultStudioState, STUDIO_SMART_RECIPE, studioCandidate } from '@/features/bot-trading/quant-studio';
import { isDynamicPolicy } from '@/features/bot-trading/quote-target';
import early from '../../tests/fixtures/bot-trading/xorDaiSmartTiming20261216.json';
import middle from '../../tests/fixtures/bot-trading/xorDaiSmartSix20261216.json';
import fourth from '../../tests/fixtures/bot-trading/xorDaiSmartEight20261216.json';
import { comparisonPanels, smartNineForwardObservation, smartTenForwardObservation } from './super-smart-compare';
import { smartIntrahour } from './smart-intrahour';
import { grantCohorts, grantPolicies, higherGrantFees, launchReview, outcome } from './super-smart-forward';

const grantHours = 336;
export const scenarios = [
  'direct',
  'competing-quote',
  'competing-inclusion',
  'delayed-inclusion',
  'failed-buy',
  'failed-sell',
  'fee-rise',
  'missed-close',
  50,
  25,
  15,
  14,
  13,
  10,
] as const;

/** Always run the direct control alongside any optional hourly stress observations. */
export function hourlyScenarios(depths: readonly number[]) {
  assert(
    new Set(depths).size === depths.length &&
      depths.every((d) => Number.isInteger(d) && ((d >= 10 && d <= 15) || [25, 50, 75].includes(d))),
    'Expected distinct hourly exit depths from 10 to 15 or 25, 50, 75'
  );
  return ['direct', ...depths] as const;
}

/** Emit unaggregated rows. Count refused launches separately from accepted, idle sessions. */
export function* grantStudy(mode: string, ...options: string[]) {
  yield* replayGrants(mode, options, false);
}

/** Compare a forward trial with its candidate's direct and reduced-depth sales at the latest full expiry. */
export function forwardGrantExits(cohort: keyof typeof grantPolicies) {
  assert(grantCohorts.includes(cohort), 'Expected a Smart grant cohort');
  return [...replayGrants('--latest', ['--' + cohort], true)].filter((row) => 'scenario' in row);
}

/** Keep forward comparisons on the same review and ledger code as the full historical CLI. */
function* replayGrants(mode: string, options: string[], exitsOnly: boolean) {
  assert(['--latest', '--daily', '--hourly'].includes(mode), 'Expected --latest, --daily or --hourly');
  let cohort: keyof typeof grantPolicies | undefined;
  let depthOption: string | undefined;
  for (const option of options) {
    const selected = grantCohorts.find((name) => option === '--' + name);
    if (selected) {
      assert(!cohort, 'Expected only one cohort');
      cohort = selected;
    } else {
      assert(depthOption === undefined, 'Expected only one depth list');
      depthOption = option;
    }
  }
  const selected = grantPolicies[cohort ?? 'twenty-two'];
  const policies = exitsOnly ? [selected[2]] : selected;
  assert(
    depthOption === undefined || (mode === '--hourly' && /^--exit-depth=\d{2}(?:,\d{2})*$/.test(depthOption)),
    'Expected --hourly --exit-depth=10,14 or a similar list of depths from 10 to 15 or 25, 50, 75'
  );
  const cases =
    mode === '--hourly'
      ? hourlyScenarios(depthOption?.split('=')[1].split(',').map(Number) ?? [])
      : exitsOnly
        ? scenarios.filter((s) => s === 'direct' || typeof s === 'number')
        : scenarios;
  assert(policies.every(isDynamicPolicy), 'Missing Smart grant policy');
  const panels = comparisonPanels('smart-ten-forward');
  const observation = smartTenForwardObservation();
  const rates = { ...observation.fees, slippagePercent: '0.5' };
  const latest = mode === '--latest';
  const pools = latest
    ? smartIntrahour(
        15,
        early.quarter,
        middle.quarter,
        fourth.quarter,
        smartNineForwardObservation().quarter,
        observation.quarter
      ).pools
    : undefined;
  const step = mode === '--hourly' ? 1 : 24;
  const preset = studioCandidate(defaultStudioState(STUDIO_SMART_RECIPE));
  for (const market of latest ? [panels.latest] : [panels.older, panels.recent]) {
    // Timing and reserve shocks leave the underlying close series unchanged.
    const prefix = prefixSums(market);
    const n = market.timestamps.length;
    // Align history to whole grants. The latest two starts explicitly answer
    // different questions, each ending at the latest verified observation.
    const starts = latest
      ? exitsOnly
        ? [n - grantHours]
        : [n - 168, n - grantHours]
      : Array.from(
          { length: Math.max(0, Math.floor((n - grantHours - 502) / step) + 1) },
          (_, i) => n - grantHours - i * step
        );
    for (const start of starts)
      for (const quotePolicy of policies) {
        const strategy = { ...preset, quotePolicy };
        const review = launchReview(market, strategy, rates, start + 1);
        const shared = {
          policy: quotePolicy,
          startUtc: new Date(market.timestamps[start]).toISOString(),
          grantHours,
          review: 'rejection' in review ? review.rejection : 'accepted',
        };
        if ('rejection' in review) {
          yield shared;
          continue;
        }
        const limit = BigInt(review.impactLimit);
        assert(limit <= 5n);
        for (const hours of latest ? [n - start] : [168, grantHours]) {
          const end = start + hours;
          const times = market.timestamps.slice(start, end);
          for (const minute of latest && !exitsOnly ? ([0, 15, 30, 45] as const) : ([0] as const)) {
            const direct: QuantProductionClock = { grantHours, quoteMinute: minute, pools };
            const run = (production: QuantProductionClock, depth = 100n) =>
              replayQuantCandidate(market, strategy, start, end, rates, prefix, {
                impactLimit: limit,
                exitDepthPercent: depth,
                production,
              });
            const reference = run(direct);
            for (const stress of cases) {
              const clock = { ...direct };
              let forced: number | undefined;
              if (stress === 'competing-quote') clock.preQuoteCompetitors = 1;
              if (stress === 'competing-inclusion') clock.competitors = 1;
              if (stress === 'delayed-inclusion') clock.inclusionMinutes = latest ? 15 : 60;
              if (stress === 'failed-buy' || stress === 'failed-sell' || stress === 'missed-close') {
                forced = reference.fills.find(
                  (f) => f.side === (stress === 'failed-sell' ? 'sell' : 'buy')
                )?.decisionAt;
                if (forced !== undefined)
                  clock.byClose = new Map([[forced, stress === 'missed-close' ? { stale: true } : { failed: true }]]);
              }
              if (stress === 'fee-rise') clock.byClose = higherGrantFees(times, rates);
              const depth = typeof stress === 'number' ? stress : 100;
              const result = stress === 'direct' ? reference : run(clock, BigInt(depth));
              yield {
                ...shared,
                scoredHours: hours,
                quoteMinute: minute,
                scenario: typeof stress === 'number' ? 'thin-exit' : stress,
                exitDepthPercent: depth,
                impactLimit: review.impactLimit,
                inclusionMinutes: clock.inclusionMinutes ?? 0,
                forcedAt: forced ? new Date(forced).toISOString() : '',
                failedSwaps: result.failedSwaps,
                failedFeesXor: result.failedFeesXor,
                missedCloses: result.missedCloses,
                pending: result.pendingSwap,
                ...outcome(result),
              };
            }
          }
        }
      }
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const rows = Array.from(grantStudy(process.argv[2], ...process.argv.slice(3)));
  const keys = Array.from(new Set(rows.flatMap((row) => Object.keys(row))));
  console.log(keys.join(','));
  for (const row of rows) {
    const fields: Record<string, unknown> = row;
    console.log(keys.map((k) => fields[k] ?? '').join(','));
  }
}
