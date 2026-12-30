/** Post-score one-hour depth study of profitable whole-lot and final balance retries.
 * Run smart-lastchance-depth.ts > depth.json inside the private replay directory.
 */
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import { balanceDepthSummary } from './smart-balance-depth';
import { executionResult } from './smart-execution';
import { withLastchanceLedger } from './smart-lastchance-ledger';
import type { LastchanceEvent } from './smart-lastchance-rule';
import type { LastchanceMode } from './smart-lastchance-validation';
import { GrantHistory } from './smart-latency-history';
import type { OpportunityEvent } from './smart-opportunity-rule';
import { remainderReceipts } from './smart-remainder-depth';
import { withReplacementLedger } from './smart-replacement-ledger';
import {
  boundedMarket,
  calendar,
  CASH,
  HOUR,
  HOURS,
  PRIOR,
  panelDigest,
  units,
  validationCandidate,
  xor,
} from './smart-validation-replay';
import { comparisonPanels, smartTenForwardObservation } from './super-smart-compare';
import { launchReview } from './super-smart-forward';

type Arm = 'replacement' | LastchanceMode;
type Run = Parameters<Parameters<typeof withLastchanceLedger>[0]>[0];
type Inputs = Parameters<typeof remainderReceipts>;
type Retry = Pick<LastchanceEvent, 'at' | 'mode' | 'wait' | 'kind' | 'value' | 'robust'>;
type Quote = Inputs[3][number] & Pick<OpportunityEvent, 'minimum'> & { lastchance?: Retry };
type Decision = Pick<Quote, 'at' | 'action'> & Pick<Retry, 'kind' | 'value' | 'robust'>;
type Baseline = Parameters<typeof balanceDepthSummary>[0][number];
type Row = { meta: Baseline['meta'] } & Record<
  Arm,
  {
    result: Baseline['replacement']['result'];
    audit: Baseline['replacement']['audit'] & { decisions: Decision[] };
  }
>;

/** Audit each decision against the inventory and fees known at signing.
 * The last partial sale resets the failure count but its proceeds and all
 * prior paid fees still contribute to the round-trip profit floor.
 */
export function lastchanceDecisions(
  arm: Arm,
  startMs: number,
  orders: readonly Quote[],
  fills: Inputs[1],
  failed: Inputs[2]
) {
  const seen = new Set<number>();
  const decisions: Decision[] = [];
  for (const e of orders) {
    if (e.lastchance === undefined) {
      assert(arm === 'replacement' || e.action === 'submit', 'Untagged wait');
      continue;
    }
    const { at, action } = e;
    const { kind, value, robust, wait } = e.lastchance;
    assert(
      arm !== 'replacement' && e.side === 'sell' && e.lastchance.mode === arm && e.lastchance.at === at,
      'Unexpected retry tag'
    );
    assert.equal(wait, arm === 'lastchanceValue' ? value : robust, 'Inconsistent retry signal');
    assert.equal(action, wait ? 'wait' : 'submit', 'Unexpected retry action');
    assert(at % HOUR === 0 && at > startMs && at < startMs + (HOURS - 6) * HOUR, 'Invalid retry clock');
    const buy = fills.findLast((f) => f.side === 'buy' && f.timestamp < at);
    assert(buy && !seen.has(buy.timestamp), 'Expected one decision per purchase');
    seen.add(buy.timestamp);
    const sales = fills.filter((f) => f.side === 'sell' && f.timestamp > buy.timestamp && f.timestamp < at);
    assert(
      sales.every((f) => f.partial),
      'Lot already closed'
    );
    assert.equal(kind, sales.length ? 'balance' : 'whole', 'Incorrect retry kind');
    const held = sales.reduce((n, f) => n - units(f.input), units(buy.output));
    assert(held > 0n && BigInt(e.input) === held, 'Expected full current inventory');
    const last = sales.at(-1) ?? buy;
    const misses = failed.filter((f) => f.side === 'sell' && f.timestamp > buy.timestamp && f.timestamp < at);
    assert(
      misses.some((f) => f.timestamp > last.timestamp && units(f.fee) > 0n),
      'No settled sale miss'
    );
    const proceeds = sales.reduce((n, f) => n + units(f.output), BigInt(e.minimum));
    const fees = [buy, ...sales, ...misses].reduce((n, f) => n + units(f.fee), BigInt(e.fee));
    assert(proceeds > units(buy.input) + fees, 'Unprofitable retry after fees');
    const receipt = [...fills, ...failed].filter((f) => f.quotedAt === at);
    assert.equal(receipt.length, Number(action === 'submit'), 'Retry receipt mismatch');
    if (receipt.length) {
      assert(receipt[0].side === 'sell' && receipt[0].timestamp === at + HOUR);
      assert.equal(units(receipt[0].fee), BigInt(e.fee));
      if ('input' in receipt[0]) {
        assert.equal(units(receipt[0].input), held);
        assert(units(receipt[0].output) >= BigInt(e.minimum));
      }
    }
    decisions.push({ at, action, kind, value, robust });
  }
  return decisions;
}

/** Reuse the previous account scorer with the independent receipts from each
 * arm. Count overlapping starts separately from distinct decision hours.
 */
export function lastchanceDepthSummary(rows: readonly Row[]) {
  const paired = balanceDepthSummary(
    rows.map((r) => ({
      meta: r.meta,
      replacement: r.replacement,
      balanceScreen: r.lastchanceScreen,
      balanceFees: r.lastchanceValue,
      balance: r.lastchance,
    }))
  );
  const metrics = (arm: Arm, summary: typeof paired.replacement) => {
    const eligible = rows.flatMap((r) => r[arm].audit.decisions);
    const waits = eligible.filter((e) => e.action === 'wait');
    const balances = eligible.filter((e) => e.kind === 'balance').length;
    assert(balances <= summary.partials.withMiss.lots && eligible.length <= summary.failed);
    return {
      ...summary,
      lastchance: {
        eligible: eligible.length,
        waits: waits.length,
        eligibleHours: new Set(eligible.map((e) => e.at)).size,
        waitHours: new Set(waits.map((e) => e.at)).size,
        whole: eligible.length - balances,
        balances,
      },
    };
  };
  return {
    replacement: metrics('replacement', paired.replacement),
    lastchanceScreen: metrics('lastchanceScreen', paired.balanceScreen),
    lastchanceValue: metrics('lastchanceValue', paired.balanceFees),
    lastchance: metrics('lastchance', paired.balance),
    vsReplacement: {
      lastchanceScreen: paired.vsReplacement.balanceScreen,
      lastchanceValue: paired.vsReplacement.balanceFees,
      lastchance: paired.vsReplacement.balance,
    },
  };
}

/** Hold the one-hour inclusion delay fixed. Every policy and sale depth has
 * its own receipt history on both pinned development panels.
 */
export function lastchanceDepth() {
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
      lastchanceScreen: new GrantHistory(),
      lastchanceValue: new GrantHistory(),
      lastchance: new GrantHistory(),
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
            decisions: lastchanceDecisions(arm, startMs, orders, replayed.fills, replayed.failedFills ?? []),
            failedFeesXor: xor((replayed.failedFills ?? []).reduce((s, r) => s + units(r.fee), 0n)),
          },
        };
      };
      return {
        meta: { panel, phase, startMs, review: check.rejection ?? 'accepted' },
        replacement: replay('replacement'),
        lastchanceScreen: replay('lastchanceScreen'),
        lastchanceValue: replay('lastchanceValue'),
        lastchance: replay('lastchance'),
      };
    });
    const primary = lastchanceDepthSummary(rows.filter((r) => !r.meta.phase)),
      daily = lastchanceDepthSummary(rows);
    assert.deepEqual(
      [primary.replacement.grants, primary.replacement.accepted, daily.replacement.accepted],
      [14, 10, 117]
    );
    const detail = rows
      .map((r) => ({
        ...r.meta,
        replacement: r.replacement.audit,
        lastchanceScreen: r.lastchanceScreen.audit,
        lastchanceValue: r.lastchanceValue.audit,
        lastchance: r.lastchance.audit,
      }))
      .filter(({ replacement, lastchanceScreen, lastchanceValue, lastchance }) =>
        [replacement, lastchanceScreen, lastchanceValue, lastchance].some(
          (a) => a.splits.length || a.failedFeesXor !== '0'
        )
      );
    return { depth, primary, daily, detail };
  };
  return withReplacementLedger(
    (replacement) =>
      withLastchanceLedger(
        (lastchanceScreen) =>
          withLastchanceLedger(
            (lastchanceValue) =>
              withLastchanceLedger(
                (lastchance) =>
                  [25, 33, 50, 75, 100].map((depth) =>
                    compare({ replacement, lastchanceScreen, lastchanceValue, lastchance }, depth)
                  ),
                'lastchance'
              ),
            'lastchanceValue'
          ),
        'lastchanceScreen'
      ),
    'replacement'
  );
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  assert.equal(process.argv.length, 2);
  console.log(JSON.stringify(lastchanceDepth(), null, 2));
}
