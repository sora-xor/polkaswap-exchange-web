/** Independent audit on the pinned Balance accounts. Compare both choices
 * after the same paid receipt. Run smart-resubmit-forks.ts > forks.json. */
import { firstRetry, type balanceSkip } from './smart-balance-skip';
import { executionResult } from './smart-execution';
import { withResubmitLedger } from './smart-resubmit-ledger';
import type { ResubmitEvent } from './smart-resubmit-rule';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { balanceReceipts, type balanceForks } from './smart-balance-forks';
import { quotedCredit } from './smart-cadence-audit';
import { GrantHistory } from './smart-latency-history';
import type { OpportunityEvent } from './smart-opportunity-rule';
import { withReplacementLedger } from './smart-replacement-ledger';
import {
  boundedMarket,
  calendar,
  HOUR,
  HOURS,
  panelDigest,
  PRIOR,
  units,
  validationCandidate,
  xor,
} from './smart-validation-replay';
import { comparisonPanels, smartTenForwardObservation } from './super-smart-compare';
import { launchReview } from './super-smart-forward';

type Outcome = ReturnType<typeof balanceReceipts>;

type Run = Parameters<Parameters<typeof withResubmitLedger>[0]>[0];
type Order = OpportunityEvent & { resubmit?: ResubmitEvent };
type Score = {
  signed: number | null;
  firstFill: boolean;
  misses: number;
  closed: boolean;
  profit: boolean;
  cashXor: string;
  failedXor: string;
  timeMs: number;
};
type Pair = { at: number; decision: ResubmitEvent; now: Score; later: Score; selected: Score };

/** Measure only new signatures and fees from the retry onward, retaining
 * all earlier receipts in the round trip's final net cash. */
export function retryOutcome(out: Outcome, hour: number, fee: bigint): Score {
  assert(Number.isSafeInteger(hour) && hour > 0 && fee > 0n && out.msToCloseOrLimit >= HOUR * hour);
  const future = out.attempts.filter((a) => a.hour >= hour);
  assert(future.every((a) => a.balance && a.state !== 'forced miss'));
  const misses = future.filter((a) => a.state === 'paid miss').length;
  return {
    signed: future.length ? future[0].hour - hour : null,
    firstFill: future[0]?.state === 'filled',
    misses,
    closed: out.closed,
    profit: out.profit,
    cashXor: out.cashXor,
    failedXor: xor(fee * BigInt(misses)),
    timeMs: out.msToCloseOrLimit - hour * HOUR,
  };
}

/** Treat shared signing hours as clusters. Omit unsupported forecasts from
 * probability scores only. Include every eligible order in realized totals. */
export function gradeRetries(rows: readonly Pair[]) {
  const blocks = Array.from(Map.groupBy(rows, (r) => r.at).values());
  const grade = (arm: 'now' | 'later' | 'selected') => {
    const pred = (r: Pair) => r.decision.forecast[arm === 'selected' ? (r.decision.wait ? 'later' : 'now') : arm];
    const scores = (groups: Pair[][]) => {
      const sample = groups.map((g) => g.filter((r) => pred(r))).filter((g) => g.length);
      if (!sample.length) return null;
      const mean = (f: (r: Pair) => bigint) =>
        sample.reduce((s, g) => s + g.reduce((a, r) => a + f(r), 0n) / BigInt(g.length), 0n) / BigInt(sample.length);
      const score = (
        field: 'signedBps' | 'nextHourBps' | 'firstFillBps' | 'closedBps' | 'profitBps',
        test: (r: Score) => boolean
      ) => {
        const p = (r: Pair) => BigInt(pred(r)![field]),
          y = (r: Pair) => (test(r[arm]) ? 10000n : 0n);
        return {
          expectedBps: Number(mean(p)),
          observedBps: Number(mean(y)),
          brier: Number(mean((r) => (p(r) - y(r)) ** 2n)) / 1e8,
        };
      };
      return {
        orders: sample.flat().length,
        groups: sample.length,
        signed: score('signedBps', (r) => r.signed !== null),
        next: score('nextHourBps', (r) => r.signed === 1),
        firstFill: score('firstFillBps', (r) => r.firstFill),
        closed: score('closedBps', (r) => r.closed),
        profit: score('profitBps', (r) => r.profit),
        forecastCashXor: xor(mean((r) => BigInt(pred(r)!.cash))),
        cashXor: xor(mean((r) => units(r[arm].cashXor))),
        forecastFailedXor: xor(mean((r) => BigInt(pred(r)!.failedFees))),
        failedXor: xor(mean((r) => units(r[arm].failedXor))),
        forecastTimeMs: Number(mean((r) => BigInt(pred(r)!.msToCloseOrLimit))),
        timeMs: Number(mean((r) => BigInt(r[arm].timeMs))),
      };
    };
    const total = (subset: readonly Pair[]) => {
      const all = subset.map((r) => r[arm]);
      return {
        orders: all.length,
        next: all.filter((o) => o.signed === 1).length,
        noOrder: all.filter((o) => o.signed === null).length,
        firstFill: all.filter((o) => o.firstFill).length,
        closed: all.filter((o) => o.closed).length,
        profit: all.filter((o) => o.profit).length,
        misses: all.reduce((n, o) => n + o.misses, 0),
        failedXor: xor(all.reduce((n, o) => n + units(o.failedXor), 0n)),
        cashXor: xor(all.reduce((n, o) => n + units(o.cashXor), 0n)),
        deltaXor: xor(subset.reduce((n, r) => n + units(r[arm].cashXor) - units(r.now.cashXor), 0n)),
      };
    };
    return {
      total: total(rows),
      byOrder: scores(rows.map((r) => [r])),
      byHour: scores(blocks),
      omissions: blocks.map(([r]) => ({ removed: r.at, ...total(rows.filter((x) => x.at !== r.at)) })),
    };
  };
  return {
    hours: blocks.length,
    waits: rows.filter((r) => r.decision.wait).length,
    now: grade('now'),
    later: grade('later'),
    selected: grade('selected'),
  };
}

/** Use only the baseline history before branching. Reprice every submitted
 * amount and reconcile both natural and deliberately missed receipts. */
export function resubmitForks() {
  const data: ReturnType<typeof balanceForks> = JSON.parse(
    readFileSync('docs/reports/smart-balance/forks.json', 'utf8')
  );
  const skipped: ReturnType<typeof balanceSkip> = JSON.parse(
    readFileSync('docs/reports/smart-balance/skip.json', 'utf8')
  );
  const { older, recent } = comparisonPanels('smart-ten-forward');
  assert.equal(panelDigest(older), '25d017c90a6998335896b8b2acfa2b40ff790da020edf5168f8ec0895602e9e9');
  assert.equal(panelDigest(recent), '15ab7fd830e7f29d67e2fa70ba7b3305a7686d11933121d7d2d7927db3510dcd');
  assert.equal(recent.timestamps.at(-1), Date.UTC(2026, 11, 16, 6));
  assert.deepEqual(
    data.map((d) => d.depth),
    [25, 33]
  );
  const strategy = validationCandidate('smart-v22');
  const rates = { ...smartTenForwardObservation().fees, slippagePercent: '0.5' };
  const launches = Object.entries({ older, recent })
    .flatMap(([panel, m]) =>
      calendar(m).map(({ index, phase }) => ({
        panel,
        phase,
        startMs: m.timestamps[index],
        market: boundedMarket(m, index - PRIOR, index + HOURS),
        check: launchReview(boundedMarket(m, index - PRIOR, index + 1), strategy, rates),
      }))
    )
    .filter((x) => x.check.rejection === undefined);
  assert.equal(launches.length, 117);

  return withReplacementLedger(
    (base) =>
      withResubmitLedger(
        (blanket) =>
          withResubmitLedger(
            (model) =>
              data.map(({ depth, rows }) => {
                const history = new GrantHistory();
                const previous = skipped.find((x) => x.depth === depth)!.results;
                const results = launches.flatMap(({ panel, phase, startMs, market, check }) => {
                  assert(check.rejection === undefined);
                  const chain = history.open(panel, phase, 'depth' + depth, startMs);
                  const play = (run: Run, forced?: number) => {
                    const orders: Order[] = [];
                    const byClose = new Map<number, { failed: boolean }>();
                    if (forced !== undefined) byClose.set(forced, { failed: true });
                    const account = run(market, strategy, PRIOR, PRIOR + HOURS, rates, undefined, {
                      production: { grantHours: HOURS, quoteMinute: 0, inclusionMinutes: 60, byClose },
                      fillSlippageBps: 50n,
                      exitDepthPercent: BigInt(depth),
                      impactLimit: BigInt(check.impactLimit),
                      opportunity: true,
                      conservativeMarks: true,
                      bidObservations: chain.history,
                      observeOpportunity: (o) => orders.push(o),
                    });
                    const receipts = [...account.fills, ...(account.failedFills ?? [])].sort(
                      (a, b) => a.timestamp - b.timestamp
                    );
                    return { orders, account, receipts };
                  };
                  const observed = play(base);
                  chain.close(observed.account);
                  const row = rows.find((r) => r.startMs === startMs && r.panel === panel && r.phase === phase);
                  if (!row) return [];
                  const { at, remainingMs } = row;
                  const buy = observed.receipts.find((r) => r.side === 'buy' && 'input' in r);
                  assert(buy && 'input' in buy);
                  const fee = units(rates.sellNetworkFeeXor ?? rates.networkFeeXor);
                  const terms = {
                    at,
                    remainingMs,
                    basis: String(units(row.basisXor)),
                    failed: String(units(row.priorFailedXor)),
                    held: String(units(row.heldDai)),
                    fee: String(fee),
                  };

                  return (['ordinary', 'stress'] as const).flatMap((mode) => {
                    const before = row.base[mode];
                    const hour = firstRetry(before);
                    const forced =
                      mode === 'stress' && before.firstBalance !== null ? at + before.firstBalance * HOUR : undefined;
                    const original = forced === undefined ? observed : play(base, forced);
                    const after = play(blanket, forced),
                      selected = play(model, forced);
                    const checkLot = (s: typeof observed) =>
                      balanceReceipts(
                        terms,
                        units(buy.fee),
                        s.orders,
                        s.receipts,
                        (time, sold, amount, signing) => {
                          const i = market.timestamps.indexOf(time);
                          assert(i >= PRIOR);
                          const x = (market.xorReserves[i] * BigInt(depth)) / 100n,
                            t = (market.tokenReserves[i] * BigInt(depth)) / 100n;
                          if (signing) assert(19n * amount <= t + sold);
                          return quotedCredit(
                            'sell',
                            amount,
                            (x * t) / (t + sold),
                            t + sold,
                            units(rates.sellSwapFeePercent),
                            50n
                          );
                        },
                        forced
                      );
                    assert.deepEqual(checkLot(original), before);

                    const decision = selected.orders.find((o) => o.resubmit)?.resubmit;
                    const alternate = after.orders.find((o) => o.resubmit)?.resubmit;
                    assert.equal(!!decision, !!alternate);
                    if (!decision || !alternate) {
                      assert.deepEqual(original.orders, after.orders);
                      assert.deepEqual(original.orders, selected.orders);
                      assert.deepEqual(original.receipts, after.receipts);
                      assert.deepEqual(original.receipts, selected.receipts);
                      return [];
                    }
                    assert(hour !== null);
                    const retry = at + hour * HOUR;
                    assert.equal(decision.at, retry);
                    assert.equal(decision.wait, decision.robust);
                    assert.deepEqual(alternate, { ...decision, mode: 'resubmitWait', wait: true });
                    assert.equal(after.orders.filter((o) => o.resubmit).length, 1);
                    assert.equal(selected.orders.filter((o) => o.resubmit).length, 1);
                    const order = original.orders.find((o) => o.at === retry);
                    assert(order && order.side === 'sell' && order.action === 'submit');
                    assert.equal(order.input, decision.held);
                    assert.equal(order.minimum, decision.credit);
                    for (const branch of [after, selected]) {
                      assert.deepEqual(
                        branch.orders.filter((o) => o.at < retry),
                        original.orders.filter((o) => o.at < retry)
                      );
                      assert.deepEqual(
                        branch.receipts.filter((r) => r.timestamp < retry),
                        original.receipts.filter((r) => r.timestamp < retry)
                      );
                      const waiting = branch === after || decision.wait;
                      const actual = branch.orders.find((o) => o.at === retry);
                      assert.deepEqual(actual, {
                        ...order,
                        action: waiting ? 'wait' : 'submit',
                        resubmit: branch === after ? alternate : decision,
                      });
                      assert.equal(branch.receipts.filter((r) => r.quotedAt === retry).length, waiting ? 0 : 1);
                    }
                    assert.deepEqual(selected.receipts, decision.wait ? after.receipts : original.receipts);
                    const later = checkLot(after);
                    const prior = previous.find(
                      (r) => r.startMs === startMs && r.panel === panel && r.phase === phase && r.mode === mode
                    );
                    assert(prior && prior.skip === retry);
                    assert.deepEqual(prior.after, later);
                    const audit = (branch: typeof original) => {
                      const { cash, marked, drawdown, fees, failures, fills, unsold } = executionResult(branch.account);
                      return {
                        cashXor: xor(cash),
                        markedXor: xor(marked),
                        drawdownBps: Number(drawdown),
                        feesXor: xor(fees),
                        failures,
                        fills,
                        unsold,
                      };
                    };
                    return [
                      {
                        panel,
                        phase,
                        startMs,
                        at: retry,
                        mode,
                        decision,
                        now: retryOutcome(before, hour, fee),
                        later: retryOutcome(later, hour, fee),
                        selected: retryOutcome(checkLot(selected), hour, fee),
                        grant: { now: audit(original), later: audit(after), selected: audit(selected) },
                      },
                    ];
                  });
                });
                const summary = (mode: 'ordinary' | 'stress') => {
                  const group = results.filter((r) => r.mode === mode);
                  return {
                    retries: previous.filter((r) => r.mode === mode).length,
                    eligible: group.length,
                    disjoint: gradeRetries(group.filter((r) => !r.phase)),
                    daily: gradeRetries(group),
                  };
                };
                return { depth, ordinary: summary('ordinary'), stress: summary('stress'), results };
              }),
            'resubmit'
          ),
        'resubmitWait'
      ),
    'replacement'
  );
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  assert.equal(process.argv.length, 2);
  console.log(JSON.stringify(resubmitForks(), null, 2));
}
