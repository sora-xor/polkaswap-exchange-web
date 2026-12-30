/**
 * Offline v21/v22 daily comparison. Run with Node 26 and --import tsx.
 * Pass --eighteen, --nineteen, --twenty or --twenty-one to replay earlier pairs.
 * Optional endpoints are inclusive.
 */
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import { fromCodec, toCodec } from '@/features/bot-trading/amounts';
import { prefixSums, replayQuantCandidate } from '@/features/bot-trading/quant-loop';
import { defaultStudioState, STUDIO_SMART_RECIPE, studioCandidate } from '@/features/bot-trading/quant-studio';
import { isDynamicPolicy } from '@/features/bot-trading/quote-target';
import { comparisonPanels, smartTenForwardObservation } from './super-smart-compare';
import { grantPolicies, launchReview, outcome } from './super-smart-forward';

const HOURS = 336;
export const sweepCohorts = Object.freeze(['eighteen', 'nineteen', 'twenty', 'twenty-one', 'twenty-two'] as const);
export type SweepCohort = (typeof sweepCohorts)[number];

/** Format an exact signed average, truncating toward zero at 18 decimal places. */
function decimal(value: bigint): string {
  return (value < 0n ? '-' : '') + fromCodec(String(value < 0n ? -value : value), 18);
}

/** Review both policies at every start. Only the later sale simulations depend on exit depth. */
function reviewCohort(cohort: SweepCohort) {
  assert(sweepCohorts.includes(cohort), 'Expected the v18, v19, v20, v21 or v22 cohort');
  const policies = grantPolicies[cohort].slice(1);
  assert(policies.every(isDynamicPolicy), 'Missing Smart sweep policy');
  const { older, recent } = comparisonPanels('smart-ten-forward');
  const rates = { ...smartTenForwardObservation().fees, slippagePercent: '0.5' };
  const preset = studioCandidate(defaultStudioState(STUDIO_SMART_RECIPE));
  const strategies = policies.map((quotePolicy) => ({ ...preset, quotePolicy }));
  const starts: { market: typeof older; prefix: bigint[]; start: number; impactLimit: bigint }[] = [];
  for (const market of [older, recent]) {
    // Each strategy gets its own review and ledger. The immutable close prices are common to all of them.
    const prefix = prefixSums(market);
    for (let start = market.timestamps.length - HOURS; start >= 502; start -= 24) {
      const [review, other] = strategies.map((strategy) => launchReview(market, strategy, rates, start + 1));
      if ('rejection' in review) {
        assert('rejection' in other && review.rejection === other.rejection);
        continue;
      }
      // Prior fills depend on sizing. Match the current quotes and the approved limit.
      assert(!('rejection' in other));
      assert.deepEqual(review.impacts, other.impacts);
      assert.equal(review.impactLimit, other.impactLimit);
      starts.push({ market, prefix, start, impactLimit: BigInt(review.impactLimit) });
    }
  }
  assert.equal(starts.length, 117);
  return { cohort, strategies, starts, rates };
}

/** Vary only sale reserves. Every depth gets fresh ledgers for both policies at all 117 starts. */
function runSweep(
  first = 10,
  last = 100,
  cohort: SweepCohort = 'twenty-two',
  prepared?: ReturnType<typeof reviewCohort>
) {
  assert(
    Number.isInteger(first) && Number.isInteger(last) && first >= 10 && first <= last && last <= 100,
    'Expected depths in 10–100'
  );
  const { strategies, starts, rates } = prepared?.cohort === cohort ? prepared : reviewCohort(cohort);
  const count = BigInt(starts.length);
  const lines = [
    'exitDepthPercent,policy,accepted,fills,unsold,losingTrips,cashLoss,meanCashChangeXor,meanDDPct,maxDDPct',
  ];
  for (let depth = first; depth <= last; depth++) {
    for (const strategy of strategies) {
      let fills = 0,
        unsold = 0,
        losing = 0,
        losses = 0,
        cash = 0n,
        total = 0n,
        worst = 0n;
      for (const { market, prefix, start, impactLimit } of starts) {
        const replay = replayQuantCandidate(market, strategy, start, start + HOURS, rates, prefix, {
          production: { grantHours: HOURS, quoteMinute: 0 },
          impactLimit,
          exitDepthPercent: BigInt(depth),
        });
        const r = outcome(replay);
        const dd = BigInt(toCodec(replay.drawdownPercent, 18));
        if (dd > worst) worst = dd;
        total += dd;
        const amount = r.cashChangeXor;
        cash += r.cashLoss ? -BigInt(toCodec(amount.slice(1), 18)) : BigInt(toCodec(amount, 18));
        fills += replay.trades;
        if (r.heldDai !== '0') unsold++;
        losing += r.losingTrips;
        if (r.cashLoss) losses++;
      }
      lines.push(
        [
          depth,
          strategy.quotePolicy,
          starts.length,
          fills,
          unsold,
          losing,
          losses,
          decimal(cash / count),
          decimal(total / count),
          decimal(worst),
        ].join(',')
      );
    }
  }
  return lines.join('\n') + '\n';
}

/** Run an independent sweep with a fresh review of the requested cohort. */
export function depthSweep(first = 10, last = 100, cohort: SweepCohort = 'twenty-two'): string {
  return runSweep(first, last, cohort);
}

/** Select only a supported two-policy comparison and an optional inclusive depth range. */
function runCommand(args: readonly string[], prepared?: ReturnType<typeof reviewCohort>): string {
  const [flag, ...rest] = args;
  const cohort = sweepCohorts.find((name) => flag === '--' + name);
  const bounds = cohort ? rest : args;
  assert(
    bounds.length === 0 || (bounds.length === 2 && bounds.every((value) => /^\d+$/.test(value))),
    'Expected both integer endpoints or neither'
  );
  return runSweep(
    bounds.length ? Number(bounds[0]) : undefined,
    bounds.length ? Number(bounds[1]) : undefined,
    cohort,
    prepared
  );
}

/** Run a single CLI invocation without retaining the inputs. */
export function depthSweepCommand(args: readonly string[]): string {
  return runCommand(args);
}

/** Reuse one worker's reviewed inputs across depths. A different cohort always gets its own review. */
export function prepareDepthSweepCommand(cohort: SweepCohort) {
  const prepared = reviewCohort(cohort);
  return (args: readonly string[]) => runCommand(args, prepared);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.stdout.write(depthSweepCommand(process.argv.slice(2)));
}
