/** Post-score development comparison of partial sales and remaining inventory.
 * Run smart-remainder-depth.ts > depth.json in the private replay directory.
 */
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import { executionResult } from './smart-execution';
import { executionMetrics } from './smart-execution-metrics';
import { GrantHistory } from './smart-latency-history';
import type { OpportunityEvent } from './smart-opportunity-rule';
import { withRemainderLedger } from './smart-remainder-ledger';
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

type Arm = 'replacement' | 'remainderScreen' | 'remainderSize' | 'remainder';
type Run = Parameters<Parameters<typeof withRemainderLedger>[0]>[0];
type Quote = Pick<OpportunityEvent, 'side' | 'action' | 'at' | 'input' | 'fee'>;
type Receipt = { timestamp: number; quotedAt?: number; side: 'buy' | 'sell'; fee: string };
type Fill = Receipt & { input: string; output: string; partial?: boolean; roundTripNetXor?: string };
type Miss = Receipt & { reason: string };
type Lot = {
  boughtAt: number;
  held: bigint;
  cash: bigint;
  firstAt: number | null;
  firstHeld: bigint;
  partialFills: number;
  misses: number;
  missedFees: bigint;
};
type Split = {
  boughtAt: number;
  firstAt: number;
  close: number | null;
  hoursToCloseOrExpiry: number;
  firstRemainingDai: string;
  heldDai: string;
  cashXor: string;
  partialFills: number;
  misses: number;
  missedFeesXor: string;
};

/** Reconstruct each purchase in codec units from settled receipts. Pool costs
 * already reduce the received amount. Only the final sale closes the trade.
 * A failed receipt omits the input, so recover its size from the original signature.
 */
export function remainderReceipts(
  startMs: number,
  fills: readonly Fill[],
  failed: readonly Miss[],
  orders: readonly Quote[]
) {
  const end = startMs + HOURS * HOUR;
  const sells = orders.filter((q) => q.side === 'sell' && q.action === 'submit');
  const signed = new Map(sells.map((q) => [q.at, q]));
  assert.equal(signed.size, sells.length);
  const splits: Split[] = [];
  let lot: Lot | undefined,
    previous = startMs - 1;
  let partialMisses = 0,
    partialMissFees = 0n;
  let buysFailed = 0,
    wholeMisses = 0,
    accountCash = 0n;
  const record = (state: Lot, close: number | null) => {
    if (state.firstAt === null) return;
    assert((close === null) === state.held > 0n);
    splits.push({
      boughtAt: state.boughtAt,
      firstAt: state.firstAt,
      close,
      hoursToCloseOrExpiry: ((close ?? end) - state.firstAt) / HOUR,
      firstRemainingDai: xor(state.firstHeld),
      heldDai: xor(state.held),
      cashXor: xor(state.cash),
      partialFills: state.partialFills,
      misses: state.misses,
      missedFeesXor: xor(state.missedFees),
    });
  };
  for (const r of [...fills, ...failed].sort((a, b) => a.timestamp - b.timestamp)) {
    assert(
      r.quotedAt !== undefined && r.quotedAt > previous && r.timestamp === r.quotedAt + HOUR && r.timestamp < end,
      'Invalid receipt clock'
    );
    previous = r.timestamp;
    const fee = units(r.fee);
    assert(fee > 0n);
    accountCash -= fee;
    if (r.side === 'buy') {
      assert(!lot, 'Overlapping purchase');
      if ('reason' in r) {
        buysFailed++;
        continue;
      }
      const principal = units(r.input),
        held = units(r.output);
      assert(principal > 0n && held > 0n);
      accountCash -= principal;
      lot = {
        boughtAt: r.timestamp,
        held,
        cash: -principal - fee,
        firstAt: null,
        firstHeld: 0n,
        partialFills: 0,
        misses: 0,
        missedFees: 0n,
      };
      continue;
    }
    assert(lot, 'Sale without inventory');
    lot.cash -= fee;
    if ('reason' in r) {
      const q = signed.get(r.quotedAt);
      assert(q && BigInt(q.fee) === fee, 'Missing failed sale signature');
      const amount = BigInt(q.input);
      assert(amount > 0n && amount <= lot.held);
      if (lot.firstAt !== null) {
        lot.misses++;
        lot.missedFees += fee;
      } else if (amount < lot.held) {
        partialMisses++;
        partialMissFees += fee;
      } else wholeMisses++;
      continue;
    }
    const sold = units(r.input),
      proceeds = units(r.output);
    assert(sold > 0n && sold <= lot.held && proceeds > 0n, 'Invalid settled sale');
    accountCash += proceeds;
    lot.cash += proceeds;
    lot.held -= sold;
    assert.equal(!!r.partial, lot.held > 0n, 'Incorrect partial flag');
    if (lot.held) {
      assert.equal(r.roundTripNetXor, undefined);
      if (lot.firstAt === null) {
        lot.firstAt = r.timestamp;
        lot.firstHeld = lot.held;
      }
      lot.partialFills++;
      continue;
    }
    if (r.roundTripNetXor !== undefined) assert.equal(units(r.roundTripNetXor), lot.cash, 'Inconsistent cycle result');
    record(lot, r.timestamp);
    lot = undefined;
  }
  if (lot) record(lot, null);
  assert.equal(buysFailed + wholeMisses + partialMisses + splits.reduce((n, r) => n + r.misses, 0), failed.length);
  return {
    splits,
    partialMisses,
    partialMissFeesXor: xor(partialMissFees),
    buysFailed,
    wholeMisses,
    accountCashXor: xor(accountCash),
    unsold: !!lot,
  };
}

type Audit = ReturnType<typeof remainderReceipts>;
type Row = {
  meta: { panel: string; phase: number; startMs: number; review: string };
} & Record<Arm, { result: ReturnType<typeof executionResult>; audit: Audit }>;

/** Count failures on smaller signatures before the first partial receipt separately
 * from failures on the remaining DAI. Unsold inventory contributes no closing profit.
 */
function summarizeRemainders(accounts: readonly Audit[]) {
  const all = accounts.flatMap((a) => a.splits);
  const closed = all.filter((r) => r.close !== null),
    open = all.filter((r) => r.close === null);
  const cash = (lots: Split[]) => xor(lots.reduce((s, r) => s + units(r.cashXor), 0n));
  const hours = all.reduce((s, r) => s + r.hoursToCloseOrExpiry, 0);
  return {
    firstSales: all.length,
    distinctHours: new Set(all.map((r) => r.firstAt)).size,
    partialFills: all.reduce((n, r) => n + r.partialFills, 0),
    closed: closed.length,
    unsold: open.length,
    profitable: closed.filter((r) => units(r.cashXor) > 0n).length,
    flat: closed.filter((r) => units(r.cashXor) === 0n).length,
    losing: closed.filter((r) => units(r.cashXor) < 0n).length,
    buysFailed: accounts.reduce((n, a) => n + a.buysFailed, 0),
    wholeMisses: accounts.reduce((n, a) => n + a.wholeMisses, 0),
    partialMisses: accounts.reduce((n, a) => n + a.partialMisses, 0),
    partialMissFeesXor: xor(accounts.reduce((n, a) => n + units(a.partialMissFeesXor), 0n)),
    remainderMisses: all.reduce((n, r) => n + r.misses, 0),
    remainderMissFeesXor: xor(all.reduce((n, r) => n + units(r.missedFeesXor), 0n)),
    closedNetXor: cash(closed),
    openCashXor: cash(open),
    hoursToCloseOrExpiry: hours,
    meanHoursToCloseOrExpiry: all.length ? hours / all.length : null,
  };
}

/** Keep each refusal and compare each arm with Replacement on identical starts. */
export function remainderDepthSummary(rows: readonly Row[]) {
  const pair = (arm: Exclude<Arm, 'replacement'>) =>
    executionMetrics(rows.map((r) => ({ ...r.meta, baseline: r.replacement.result, candidate: r[arm].result })));
  const screen = pair('remainderScreen'),
    size = pair('remainderSize'),
    both = pair('remainder');
  const metrics = (arm: Arm, account: typeof both.baseline) => {
    const partials = summarizeRemainders(
      rows.map((r) => {
        const { result, audit } = r[arm];
        assert.equal(result.cash, units(audit.accountCashXor));
        assert.equal(result.unsold, audit.unsold);
        return audit;
      })
    );
    assert.equal(
      account.failed,
      partials.buysFailed + partials.wholeMisses + partials.partialMisses + partials.remainderMisses
    );
    assert(partials.unsold <= account.open);
    return { ...account, partials };
  };
  return {
    replacement: metrics('replacement', both.baseline),
    remainderScreen: metrics('remainderScreen', screen.candidate),
    remainderSize: metrics('remainderSize', size.candidate),
    remainder: metrics('remainder', both.candidate),
    vsReplacement: { remainderScreen: screen.delta, remainderSize: size.delta, remainder: both.delta },
  };
}

/** Hold the one-hour inclusion delay fixed. Every policy and sale depth has
 * its own receipt history on both pinned development panels.
 */
export function remainderDepth() {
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
      remainderScreen: new GrantHistory(),
      remainderSize: new GrantHistory(),
      remainder: new GrantHistory(),
    };
    const rows = launches.map(({ panel, phase, startMs, market, check }) => {
      const replay = (arm: Arm) => {
        if (check.rejection !== undefined) return { result: CASH, audit: remainderReceipts(startMs, [], [], []) };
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
          audit: remainderReceipts(startMs, replayed.fills, replayed.failedFills ?? [], orders),
        };
      };
      return {
        meta: { panel, phase, startMs, review: check.rejection ?? 'accepted' },
        replacement: replay('replacement'),
        remainderScreen: replay('remainderScreen'),
        remainderSize: replay('remainderSize'),
        remainder: replay('remainder'),
      };
    });
    const primary = remainderDepthSummary(rows.filter((r) => !r.meta.phase)),
      daily = remainderDepthSummary(rows);
    assert.deepEqual(
      [primary.replacement.grants, primary.replacement.accepted, daily.replacement.accepted],
      [14, 10, 117]
    );
    const detail = rows
      .map((r) => ({
        ...r.meta,
        replacement: r.replacement.audit,
        remainderScreen: r.remainderScreen.audit,
        remainderSize: r.remainderSize.audit,
        remainder: r.remainder.audit,
      }))
      .filter(({ replacement, remainderScreen, remainderSize, remainder }) =>
        [replacement, remainderScreen, remainderSize, remainder].some((a) => a.splits.length || a.partialMisses)
      );
    return { depth, primary, daily, detail };
  };
  return withReplacementLedger(
    (replacement) =>
      withRemainderLedger(
        (remainderScreen) =>
          withRemainderLedger(
            (remainderSize) =>
              withRemainderLedger(
                (remainder) =>
                  [25, 33, 50, 75, 100].map((depth) =>
                    compare({ replacement, remainderScreen, remainderSize, remainder }, depth)
                  ),
                'remainder'
              ),
            'remainderSize'
          ),
        'remainderScreen'
      ),
    'replacement'
  );
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  assert.equal(process.argv.length, 2);
  console.log(JSON.stringify(remainderDepth(), null, 2));
}
