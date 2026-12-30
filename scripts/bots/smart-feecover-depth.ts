/** Post-score one-hour depth study of profitable whole-lot and final balance retries.
 * Run smart-feecover-depth.ts > depth.json inside the private replay directory.
 */
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import { executionResult } from './smart-execution';
import { withFeecoverLedger } from './smart-feecover-ledger';
import type { FeecoverEvent } from './smart-feecover-rule';
import type { FeecoverMode } from './smart-feecover-validation';
import { lastchanceDecisions, lastchanceDepthSummary } from './smart-lastchance-depth';
import { GrantHistory } from './smart-latency-history';
import type { OpportunityEvent } from './smart-opportunity-rule';
import { remainderReceipts } from './smart-remainder-depth';
import { withReplacementLedger } from './smart-replacement-ledger';
import {
  boundedMarket,
  calendar,
  CASH,
  HOURS,
  PRIOR,
  panelDigest,
  units,
  validationCandidate,
  xor,
} from './smart-validation-replay';
import { comparisonPanels, smartTenForwardObservation } from './super-smart-compare';
import { launchReview } from './super-smart-forward';

type Arm = 'replacement' | FeecoverMode;
type Run = Parameters<Parameters<typeof withFeecoverLedger>[0]>[0];
type Inputs = Parameters<typeof remainderReceipts>;
type Retry = Pick<FeecoverEvent, 'at' | 'mode' | 'wait' | 'kind' | 'value' | 'robust'>;
type Quote = Inputs[3][number] & Pick<OpportunityEvent, 'minimum'> & { feecover?: Retry };
type Baseline = Parameters<typeof lastchanceDepthSummary>[0][number];
type Row = Pick<Baseline, 'meta'> & Record<Arm, Baseline['replacement']>;
const prior = {
  replacement: 'replacement',
  feecoverScreen: 'lastchanceScreen',
  feecoverValue: 'lastchanceValue',
  feecover: 'lastchance',
} as const satisfies Record<Arm, Parameters<typeof lastchanceDecisions>[0]>;

/** Preserve each new signal and receipt. Map only the policy labels for
 * the existing audit of missed sales, net profitability and one-hour delays.
 */
export function feecoverDecisions(
  arm: Arm,
  startMs: number,
  orders: readonly Quote[],
  fills: Inputs[1],
  failed: Inputs[2]
) {
  const quotes = orders.map(({ feecover, side, at, action, fee, input, minimum }) => {
    const quote = { side, at, action, fee, input, minimum };
    if (feecover === undefined) return quote;
    assert(arm !== 'replacement' && feecover.mode === arm, 'Unexpected retry tag');
    return { ...quote, lastchance: { ...feecover, mode: prior[arm] } };
  });
  return lastchanceDecisions(prior[arm], startMs, quotes, fills, failed);
}

/** Compare independent histories on the same calendar with the previous
 * scorer, keeping distinct hours separate from overlapping grant counts.
 */
export function feecoverDepthSummary(rows: readonly Row[]) {
  const paired = lastchanceDepthSummary(
    rows.map((r) => ({
      meta: r.meta,
      replacement: r.replacement,
      lastchanceScreen: r.feecoverScreen,
      lastchanceValue: r.feecoverValue,
      lastchance: r.feecover,
    }))
  );
  const metrics = ({ lastchance, ...summary }: typeof paired.replacement) => ({ ...summary, feecover: lastchance });
  return {
    replacement: metrics(paired.replacement),
    feecoverScreen: metrics(paired.lastchanceScreen),
    feecoverValue: metrics(paired.lastchanceValue),
    feecover: metrics(paired.lastchance),
    vsReplacement: {
      feecoverScreen: paired.vsReplacement.lastchanceScreen,
      feecoverValue: paired.vsReplacement.lastchanceValue,
      feecover: paired.vsReplacement.lastchance,
    },
  };
}

/** Hold the one-hour inclusion delay fixed. Every policy and sale depth has
 * its own receipt history on both pinned development panels.
 */
export function feecoverDepth() {
  const { older, recent } = comparisonPanels('smart-ten-forward');
  assert.equal(panelDigest(older), '25d017c90a6998335896b8b2acfa2b40ff790da020edf5168f8ec0895602e9e9');
  assert.equal(panelDigest(recent), '15ab7fd830e7f29d67e2fa70ba7b3305a7686d11933121d7d2d7927db3510dcd');
  assert.equal(recent.timestamps.at(-1), Date.UTC(2026, 11, 16, 6));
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
  const compare = (ledgers: Record<Arm, Run>, depth: number) => {
    const histories = {
      replacement: new GrantHistory(),
      feecoverScreen: new GrantHistory(),
      feecoverValue: new GrantHistory(),
      feecover: new GrantHistory(),
    };
    const rows = launches.map(({ panel, phase, startMs, market, check }) => {
      const replay = (arm: Arm): Row[Arm] => {
        if (check.rejection !== undefined)
          return {
            result: CASH,
            audit: { ...remainderReceipts(startMs, [], [], []), failedFeesXor: '0', decisions: [] },
          };
        const chain = histories[arm].open(panel, phase, 'depth' + depth, startMs);
        const orders: Quote[] = [];
        const replayed = ledgers[arm](market, strategy, PRIOR, PRIOR + HOURS, rates, undefined, {
          production: { grantHours: HOURS, quoteMinute: 0, inclusionMinutes: 60 },
          fillSlippageBps: 50n,
          exitDepthPercent: BigInt(depth),
          impactLimit: BigInt(check.impactLimit),
          opportunity: true,
          conservativeMarks: true,
          bidObservations: chain.history,
          observeOpportunity: (e) => orders.push(e),
        });
        chain.close(replayed);
        return {
          result: executionResult(replayed),
          audit: {
            ...remainderReceipts(startMs, replayed.fills, replayed.failedFills ?? [], orders),
            decisions: feecoverDecisions(arm, startMs, orders, replayed.fills, replayed.failedFills ?? []),
            failedFeesXor: xor((replayed.failedFills ?? []).reduce((s, r) => s + units(r.fee), 0n)),
          },
        };
      };
      return {
        meta: { panel, phase, startMs, review: check.rejection ?? 'accepted' },
        replacement: replay('replacement'),
        feecoverScreen: replay('feecoverScreen'),
        feecoverValue: replay('feecoverValue'),
        feecover: replay('feecover'),
      };
    });
    const primary = feecoverDepthSummary(rows.filter((r) => !r.meta.phase)),
      daily = feecoverDepthSummary(rows);
    assert.deepEqual(
      [primary.replacement.grants, primary.replacement.accepted, daily.replacement.accepted],
      [14, 10, 117]
    );
    const detail = rows
      .map((r) => ({
        ...r.meta,
        replacement: r.replacement.audit,
        feecoverScreen: r.feecoverScreen.audit,
        feecoverValue: r.feecoverValue.audit,
        feecover: r.feecover.audit,
      }))
      .filter(({ replacement, feecoverScreen, feecoverValue, feecover }) =>
        [replacement, feecoverScreen, feecoverValue, feecover].some((a) => a.splits.length || a.failedFeesXor !== '0')
      );
    return { depth, primary, daily, detail };
  };
  return withReplacementLedger(
    (replacement) =>
      withFeecoverLedger(
        (feecoverScreen) =>
          withFeecoverLedger(
            (feecoverValue) =>
              withFeecoverLedger(
                (feecover) =>
                  [25, 33, 50, 75, 100].map((depth) =>
                    compare({ replacement, feecoverScreen, feecoverValue, feecover }, depth)
                  ),
                'feecover'
              ),
            'feecoverValue'
          ),
        'feecoverScreen'
      ),
    'replacement'
  );
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  assert.equal(process.argv.length, 2);
  console.log(JSON.stringify(feecoverDepth(), null, 2));
}
