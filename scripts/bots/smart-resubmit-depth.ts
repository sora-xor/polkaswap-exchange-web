/** Post-score one-hour depth study for the first eligible remainder retry.
 * Run smart-resubmit-depth.ts > depth.json inside the private replay directory.
 */
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import { balanceDepthSummary } from './smart-balance-depth';
import { executionResult } from './smart-execution';
import { GrantHistory } from './smart-latency-history';
import { remainderReceipts } from './smart-remainder-depth';
import { withReplacementLedger } from './smart-replacement-ledger';
import { withResubmitLedger } from './smart-resubmit-ledger';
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

type Arm = 'replacement' | 'resubmitScreen' | 'resubmitWait' | 'resubmit';
type Run = Parameters<Parameters<typeof withResubmitLedger>[0]>[0];
type Inputs = Parameters<typeof remainderReceipts>;
type Quote = Inputs[3][number] & { resubmit?: unknown };
type Decision = Pick<Quote, 'at' | 'action'>;
type Baseline = Parameters<typeof balanceDepthSummary>[0][number];
type Row = { meta: Baseline['meta'] } & Record<
  Arm,
  {
    result: Baseline['replacement']['result'];
    audit: Baseline['replacement']['audit'] & { decisions: Decision[] };
  }
>;

/** Reconstruct remaining DAI at each tagged decision. Ignore ordinary waits.
 * Every eligible retry follows an actual partial receipt and a paid miss on
 * the same inventory. A wait leaves no receipt and incurs no network fee.
 */
export function resubmitDecisions(
  arm: Arm,
  startMs: number,
  orders: readonly Quote[],
  fills: Inputs[1],
  failed: Inputs[2]
) {
  const seen = new Set<number>();
  const decisions: Decision[] = [];
  for (const e of orders) {
    if (e.resubmit === undefined) continue;
    const { at, action } = e;
    assert(arm !== 'replacement' && e.side === 'sell' && e.resubmit, 'Unexpected retry tag');
    assert(action === 'wait' || action === 'submit');
    assert(at > startMs && at < startMs + HOURS * HOUR);
    const buy = fills.findLast((f) => f.side === 'buy' && f.timestamp < at);
    assert(buy && !seen.has(buy.timestamp), 'Expected one decision per purchase');
    seen.add(buy.timestamp);
    const sales = fills.filter((f) => f.side === 'sell' && f.timestamp > buy.timestamp && f.timestamp < at);
    assert(sales.length && sales.every((f) => f.partial), 'Expected open staged lot');
    const held = sales.reduce((n, f) => n - units(f.input), units(buy.output));
    assert(held > 0n && BigInt(e.input) === held, 'Expected full remainder');
    assert(
      failed.some(
        (f) => f.side === 'sell' && f.timestamp > sales[0].timestamp && f.timestamp < at && units(f.fee) > 0n
      ),
      'No settled remainder miss'
    );
    if (arm === 'resubmitWait') assert.equal(action, 'wait', 'Comparator must wait');
    const receipt = [...fills, ...failed].filter((f) => f.quotedAt === at);
    assert.equal(
      receipt.length,
      Number(action === 'submit' && at + HOUR < startMs + HOURS * HOUR),
      'Retry receipt mismatch'
    );
    if (receipt.length) {
      assert(receipt[0].side === 'sell' && receipt[0].timestamp === at + HOUR);
      assert.equal(units(receipt[0].fee), BigInt(e.fee));
    }
    decisions.push({ at, action });
  }
  return decisions;
}

/** Reuse the previous account scorer with the independent receipts from each
 * arm. Count overlapping starts separately from distinct decision hours.
 */
export function resubmitDepthSummary(rows: readonly Row[]) {
  const paired = balanceDepthSummary(
    rows.map((r) => ({
      meta: r.meta,
      replacement: r.replacement,
      balanceScreen: r.resubmitScreen,
      balanceFees: r.resubmitWait,
      balance: r.resubmit,
    }))
  );
  const metrics = (arm: Arm, summary: typeof paired.replacement) => {
    const eligible = rows.flatMap((r) => r[arm].audit.decisions);
    const waits = eligible.filter((e) => e.action === 'wait');
    assert(eligible.length <= summary.partials.withMiss.lots);
    return {
      ...summary,
      resubmit: {
        eligible: eligible.length,
        waits: waits.length,
        eligibleHours: new Set(eligible.map((e) => e.at)).size,
        waitHours: new Set(waits.map((e) => e.at)).size,
      },
    };
  };
  return {
    replacement: metrics('replacement', paired.replacement),
    resubmitScreen: metrics('resubmitScreen', paired.balanceScreen),
    resubmitWait: metrics('resubmitWait', paired.balanceFees),
    resubmit: metrics('resubmit', paired.balance),
    vsReplacement: {
      resubmitScreen: paired.vsReplacement.balanceScreen,
      resubmitWait: paired.vsReplacement.balanceFees,
      resubmit: paired.vsReplacement.balance,
    },
  };
}

/** Hold the one-hour inclusion delay fixed. Every policy and sale depth has
 * its own receipt history on both pinned development panels.
 */
export function resubmitDepth() {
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
      resubmitScreen: new GrantHistory(),
      resubmitWait: new GrantHistory(),
      resubmit: new GrantHistory(),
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
            decisions: resubmitDecisions(arm, startMs, orders, replayed.fills, replayed.failedFills ?? []),
            failedFeesXor: xor((replayed.failedFills ?? []).reduce((s, r) => s + units(r.fee), 0n)),
          },
        };
      };
      return {
        meta: { panel, phase, startMs, review: check.rejection ?? 'accepted' },
        replacement: replay('replacement'),
        resubmitScreen: replay('resubmitScreen'),
        resubmitWait: replay('resubmitWait'),
        resubmit: replay('resubmit'),
      };
    });
    const primary = resubmitDepthSummary(rows.filter((r) => !r.meta.phase)),
      daily = resubmitDepthSummary(rows);
    assert.deepEqual(
      [primary.replacement.grants, primary.replacement.accepted, daily.replacement.accepted],
      [14, 10, 117]
    );
    const detail = rows
      .map((r) => ({
        ...r.meta,
        replacement: r.replacement.audit,
        resubmitScreen: r.resubmitScreen.audit,
        resubmitWait: r.resubmitWait.audit,
        resubmit: r.resubmit.audit,
      }))
      .filter(({ replacement, resubmitScreen, resubmitWait, resubmit }) =>
        [replacement, resubmitScreen, resubmitWait, resubmit].some((a) => a.splits.length || a.failedFeesXor !== '0')
      );
    return { depth, primary, daily, detail };
  };
  return withReplacementLedger(
    (replacement) =>
      withResubmitLedger(
        (resubmitScreen) =>
          withResubmitLedger(
            (resubmitWait) =>
              withResubmitLedger(
                (resubmit) =>
                  [25, 33, 50, 75, 100].map((depth) =>
                    compare({ replacement, resubmitScreen, resubmitWait, resubmit }, depth)
                  ),
                'resubmit'
              ),
            'resubmitWait'
          ),
        'resubmitScreen'
      ),
    'replacement'
  );
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  assert.equal(process.argv.length, 2);
  console.log(JSON.stringify(resubmitDepth(), null, 2));
}
