/** Offline one-hour sale depth comparison and outcomes after failed remainder sales.
 * Run smart-balance-depth.ts > depth.json in the private replay directory.
 */
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import { withBalanceLedger } from './smart-balance-ledger';
import { executionResult } from './smart-execution';
import { GrantHistory } from './smart-latency-history';
import { remainderDepthSummary, remainderReceipts } from './smart-remainder-depth';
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

type Arm = 'replacement' | 'balanceScreen' | 'balanceFees' | 'balance';
type Run = Parameters<Parameters<typeof withBalanceLedger>[0]>[0];
type Quote = Parameters<typeof remainderReceipts>[3][number];
type Audit = ReturnType<typeof remainderReceipts> & { failedFeesXor: string };
type Row = {
  meta: { panel: string; phase: number; startMs: number; review: string };
} & Record<Arm, { result: ReturnType<typeof executionResult>; audit: Audit }>;

/** Classify each staged lot once. A miss before the first partial fill is
 * already charged to the lot, but does not identify a remainder failure.
 * Elapsed time starts at the first partial receipt and includes open lots.
 */
export function balanceCohort(lots: readonly Audit['splits'][number][]) {
  const closed = lots.filter((r) => r.close !== null);
  const open = lots.filter((r) => r.close === null);
  const hours = lots.reduce((s, r) => s + r.hoursToCloseOrExpiry, 0);
  return {
    lots: lots.length,
    distinctHours: new Set(lots.map((r) => r.firstAt)).size,
    profitable: closed.filter((r) => units(r.cashXor) > 0n).length,
    flat: closed.filter((r) => units(r.cashXor) === 0n).length,
    losing: closed.filter((r) => units(r.cashXor) < 0n).length,
    unsold: open.length,
    misses: lots.reduce((s, r) => s + r.misses, 0),
    missedFeesXor: xor(lots.reduce((s, r) => s + units(r.missedFeesXor), 0n)),
    closedNetXor: xor(closed.reduce((s, r) => s + units(r.cashXor), 0n)),
    openCashXor: xor(open.reduce((s, r) => s + units(r.cashXor), 0n)),
    hoursToCloseOrExpiry: hours,
    meanHoursToCloseOrExpiry: lots.length ? hours / lots.length : null,
  };
}

/** Map each arm's own receipts to the established paired scorer, then attach
 * the actual failure fees and conditional outcomes without changing the deltas.
 */
export function balanceDepthSummary(rows: readonly Row[]) {
  const paired = remainderDepthSummary(
    rows.map((r) => ({
      meta: r.meta,
      replacement: r.replacement,
      remainderScreen: r.balanceScreen,
      remainderSize: r.balanceFees,
      remainder: r.balance,
    }))
  );
  const metrics = (arm: Arm, summary: typeof paired.replacement) => {
    const lots = rows.flatMap((r) => r[arm].audit.splits);
    const withMiss = balanceCohort(lots.filter((r) => r.misses > 0));
    const withoutMiss = balanceCohort(lots.filter((r) => !r.misses));
    const failed = rows.reduce((s, r) => {
      const { result, audit } = r[arm];
      const paid = units(audit.failedFeesXor);
      assert(paid >= 0n && paid <= result.fees);
      assert.equal(paid > 0n, result.failures > 0);
      const staged = units(audit.partialMissFeesXor) + audit.splits.reduce((n, l) => n + units(l.missedFeesXor), 0n);
      assert(paid >= staged);
      assert.equal(paid > staged, audit.buysFailed + audit.wholeMisses > 0);
      return s + paid;
    }, 0n);
    const { partials } = summary;
    assert.equal(withMiss.misses, partials.remainderMisses);
    assert.equal(withMiss.missedFeesXor, partials.remainderMissFeesXor);
    return { ...summary, failedFeesXor: xor(failed), partials: { ...partials, withMiss, withoutMiss } };
  };
  return {
    replacement: metrics('replacement', paired.replacement),
    balanceScreen: metrics('balanceScreen', paired.remainderScreen),
    balanceFees: metrics('balanceFees', paired.remainderSize),
    balance: metrics('balance', paired.remainder),
    vsReplacement: {
      balanceScreen: paired.vsReplacement.remainderScreen,
      balanceFees: paired.vsReplacement.remainderSize,
      balance: paired.vsReplacement.remainder,
    },
  };
}

/** Hold the one-hour inclusion delay fixed. Every policy and sale depth has
 * its own receipt history on both pinned development panels.
 */
export function balanceDepth() {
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
      balanceScreen: new GrantHistory(),
      balanceFees: new GrantHistory(),
      balance: new GrantHistory(),
    };
    const rows = launches.map(({ panel, phase, startMs, market, check }) => {
      const replay = (arm: Arm) => {
        if (check.rejection !== undefined)
          return { result: CASH, audit: { ...remainderReceipts(startMs, [], [], []), failedFeesXor: '0' } };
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
            failedFeesXor: xor((replayed.failedFills ?? []).reduce((s, r) => s + units(r.fee), 0n)),
          },
        };
      };
      return {
        meta: { panel, phase, startMs, review: check.rejection ?? 'accepted' },
        replacement: replay('replacement'),
        balanceScreen: replay('balanceScreen'),
        balanceFees: replay('balanceFees'),
        balance: replay('balance'),
      };
    });
    const primary = balanceDepthSummary(rows.filter((r) => !r.meta.phase)),
      daily = balanceDepthSummary(rows);
    assert.deepEqual(
      [primary.replacement.grants, primary.replacement.accepted, daily.replacement.accepted],
      [14, 10, 117]
    );
    const detail = rows
      .map((r) => ({
        ...r.meta,
        replacement: r.replacement.audit,
        balanceScreen: r.balanceScreen.audit,
        balanceFees: r.balanceFees.audit,
        balance: r.balance.audit,
      }))
      .filter(({ replacement, balanceScreen, balanceFees, balance }) =>
        [replacement, balanceScreen, balanceFees, balance].some((a) => a.splits.length || a.failedFeesXor !== '0')
      );
    return { depth, primary, daily, detail };
  };
  return withReplacementLedger(
    (replacement) =>
      withBalanceLedger(
        (balanceScreen) =>
          withBalanceLedger(
            (balanceFees) =>
              withBalanceLedger(
                (balance) =>
                  [25, 33, 50, 75, 100].map((depth) =>
                    compare({ replacement, balanceScreen, balanceFees, balance }, depth)
                  ),
                'balance'
              ),
            'balanceFees'
          ),
        'balanceScreen'
      ),
    'replacement'
  );
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  assert.equal(process.argv.length, 2);
  console.log(JSON.stringify(balanceDepth(), null, 2));
}
