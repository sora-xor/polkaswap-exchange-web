/** Post-score counterfactuals for the pinned development panels. Run
 * smart-feecover-forks.ts > forks.json in the archived replay snapshot. */
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import { retryLot, laterSales } from './smart-lastchance-forks';
import { quotedCredit } from './smart-cadence-audit';
import { executionResult } from './smart-execution';
import { feecoverDecisions } from './smart-feecover-depth';
import { withFeecoverLedger } from './smart-feecover-ledger';
import type { FeecoverEvent } from './smart-feecover-rule';
import { GrantHistory } from './smart-latency-history';
import type { OpportunityEvent } from './smart-opportunity-rule';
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

type Run = Parameters<Parameters<typeof withFeecoverLedger>[0]>[0];
type Order = OpportunityEvent & { feecover?: FeecoverEvent };
type Receipt = { side: 'buy' | 'sell'; quotedAt?: number; timestamp: number; fee: string } & (
  { reason: string } | { input: string; output: string; partial?: boolean; roundTripNetXor?: string }
);
type Credit = (at: number, sold: bigint, input: bigint, sign: boolean) => bigint;

type Ledger = { orders: Order[]; receipts: Receipt[] };
type Terms = Parameters<typeof retryLot>[0];

/** The frozen stress targets the first included signature. A separate
 * post-score check skips natural misses to remove the first actual fill. */
export function firstSettlement(e: Terms, ledger: Ledger, removeFill = false) {
  const receipt = ledger.receipts.find((r) => r.timestamp >= e.at && (!removeFill || !('reason' in r)));
  if (!receipt) return null;
  assert(
    receipt.side === 'sell' &&
      receipt.quotedAt !== undefined &&
      receipt.quotedAt >= e.at &&
      receipt.timestamp === receipt.quotedAt + HOUR &&
      receipt.timestamp < e.at + e.remainingMs
  );
  return receipt.quotedAt;
}

/** Price and reconcile the ordinary signature first. After forcing a miss
 * the whole inventory remains. Give the existing receipt auditor only the
 * suffix and increase the prior fee basis exactly once. */
export function feeOutcome(
  e: Terms,
  ledger: Ledger,
  credit: Credit,
  forks?: { stress: Ledger; scan: Ledger },
  removeFill = false
) {
  const ordinary = retryLot(e, ledger.orders, ledger.receipts, credit);
  const miss = firstSettlement(e, ledger, removeFill);
  if (removeFill) assert(ordinary.profit && miss !== null);
  else
    assert.equal(
      miss,
      ordinary.first === null || (ordinary.first + 1) * HOUR >= e.remainingMs ? null : e.at + ordinary.first * HOUR
    );
  if (miss === null) {
    assert(!forks && !ordinary.closed && !ordinary.misses);
    return {
      ordinary,
      stress: ordinary,
      firstResult: ordinary.first === null ? ('absent' as const) : ('pending' as const),
      retry: null,
      scan: null,
    };
  }
  assert(forks);
  const { stress, scan } = forks;
  const included = miss + HOUR;
  const paid = stress.receipts.find((r) => r.quotedAt === miss);
  const actual = ledger.receipts.find((r) => r.quotedAt === miss);
  assert(actual && paid && 'reason' in paid && paid.reason === 'failed');
  assert(paid.side === 'sell' && paid.timestamp === included && units(paid.fee) === BigInt(e.fee));
  const natural = 'reason' in actual;
  const prefix = (l: Ledger) => l.orders.filter((o) => o.at <= included);
  assert.deepEqual(prefix(stress), prefix(ledger));
  assert.deepEqual(prefix(scan), prefix(stress));
  assert(!prefix(stress).some((o) => o.at > miss));
  assert.deepEqual(
    stress.receipts.filter((r) => r.timestamp < included),
    ledger.receipts.filter((r) => r.timestamp < included)
  );
  assert.deepEqual(
    scan.receipts,
    stress.receipts.filter((r) => r.timestamp <= included)
  );
  const before = ledger.receipts.filter((r) => r.timestamp >= e.at && r.timestamp < included);
  assert(before.every((r) => r.side === 'sell' && 'reason' in r && units(r.fee) === BigInt(e.fee)));
  const missesPaid = before.length + 1,
    cost = BigInt(missesPaid) * BigInt(e.fee);
  const terms = { ...e, failed: String(BigInt(e.failed) + cost) };
  const future = (l: Ledger) => l.orders.filter((o) => o.at > included);
  const suffix = retryLot(
    terms,
    future(stress),
    stress.receipts.filter((r) => r.timestamp > included),
    credit
  );
  const result = {
    ...suffix,
    first: ordinary.first,
    misses: suffix.misses + missesPaid,
    failedXor: xor(units(suffix.failedXor) + cost),
  };
  if (natural) {
    assert.deepEqual(result, ordinary);
    assert.deepEqual(future(stress), future(ledger));
    assert.deepEqual(
      stress.receipts.filter((r) => r.timestamp > included),
      ledger.receipts.filter((r) => r.timestamp > included)
    );
  }
  const { full, smaller, pending, misses, unprofitable, profitable, firstHour, lastHour } = laterSales(
    terms,
    future(scan),
    credit
  );
  return {
    ordinary,
    stress: result,
    firstResult: natural ? ('miss' as const) : ('fill' as const),
    retry: suffix.first,
    scan: { full, smaller, pending, misses, unprofitable, profitable, firstHour, lastHour },
  };
}

type Outcome = ReturnType<typeof feeOutcome> & {
  additional: { at: number; stress: ReturnType<typeof retryLot>; scan: ReturnType<typeof feeOutcome>['scan'] } | null;
};
type Pair = { decision: FeecoverEvent; now: Outcome; later: Outcome };

/** Separate natural misses from lost fills. Give each hour equal weight in
 * the second calibration and remove each hour from both economic comparisons.
 * Never use these labels in the strategy. */
export function gradeFeecover(rows: readonly Pair[]) {
  const blocks = Array.from(Map.groupBy(rows, (r) => r.decision.at).values());
  const grade = (choice: 'now' | 'later') => {
    const sample = rows.map((r) => r[choice]);
    const count = (fn: (o: Outcome) => boolean) => sample.filter(fn).length;
    const available = (o: Outcome) => !!o.scan?.profitable;
    const survived = (o: Outcome) => o.ordinary.profit && o.stress.profit;
    const score = (groups: Pair[][]) => {
      const evaluate = (
        key: 'profitBps' | 'retryBps' | 'availableBps' | 'recoveredBps' | 'survivedBps' | 'givenProfitBps',
        label: (o: Outcome) => boolean
      ) => {
        const predictions = groups
          .map((g) =>
            g.filter(
              (r) =>
                r.decision.forecast[choice][key] !== null && (key !== 'givenProfitBps' || r[choice].ordinary.profit)
            )
          )
          .filter((g) => g.length);
        if (!predictions.length) return null;
        const mean = (f: (r: Pair) => bigint) =>
          predictions.reduce((s, g) => s + g.reduce((n, r) => n + f(r), 0n) / BigInt(g.length), 0n) /
          BigInt(predictions.length);
        const p = (r: Pair) => BigInt(r.decision.forecast[choice][key]!),
          y = (r: Pair) => (label(r[choice]) ? 10000n : 0n);
        return {
          orders: predictions.flat().length,
          groups: predictions.length,
          expectedBps: Number(mean(p)),
          observedBps: Number(mean(y)),
          brier: Number(mean((r) => (p(r) - y(r)) ** 2n)) / 1e8,
        };
      };
      return {
        ordinary: evaluate('profitBps', (o) => o.ordinary.profit),
        retry: evaluate('retryBps', (o) => o.retry !== null),
        available: evaluate('availableBps', available),
        recovery: evaluate('recoveredBps', (o) => o.stress.profit),
        joint: evaluate('survivedBps', survived),
        conditional: evaluate('givenProfitBps', survived),
      };
    };
    return {
      additional: {
        tested: count((o) => o.additional !== null),
        survived: count((o) => !!o.additional?.stress.profit),
        open: count((o) => !!o.additional && !o.additional.stress.closed),
        available: count((o) => !!o.additional?.scan?.profitable),
      },
      absent: count((o) => o.firstResult === 'absent'),
      pending: count((o) => o.firstResult === 'pending'),
      natural: count((o) => o.firstResult === 'miss'),
      removed: count((o) => o.firstResult === 'fill'),
      ordinary: count((o) => o.ordinary.profit),
      survived: count(survived),
      profitableRemoved: count((o) => o.firstResult === 'fill' && o.ordinary.profit),
      survivedRemoved: count((o) => o.firstResult === 'fill' && survived(o)),
      recovered: count((o) => o.stress.profit),
      retry: count((o) => o.retry !== null),
      available: count(available),
      open: count((o) => !o.stress.closed),
      byOrder: score(rows.map((r) => [r])),
      byHour: score(blocks),
    };
  };
  const compare = (key: 'always' | 'value' | 'robust') => {
    const waits = rows.filter((r) => key === 'always' || r.decision[key]);
    const total = (rs: readonly Pair[]) => {
      const diff = (k: 'ordinary' | 'stress') => ({
        lost: rs.filter((r) => r.now[k].profit && !r.later[k].profit).length,
        rescued: rs.filter((r) => !r.now[k].profit && r.later[k].profit).length,
        closures: rs.reduce((n, r) => n + Number(r.later[k].closed) - Number(r.now[k].closed), 0),
        failures: rs.reduce((n, r) => n + r.later[k].misses - r.now[k].misses, 0),
        cashDeltaXor: xor(rs.reduce((n, r) => n + units(r.later[k].cashXor) - units(r.now[k].cashXor), 0n)),
      });
      return { waits: rs.length, ordinary: diff('ordinary'), stress: diff('stress') };
    };
    return {
      ...total(waits),
      hours: new Set(waits.map((r) => r.decision.at)).size,
      omissions: blocks.map(([r]) => ({
        removed: r.decision.at,
        ...total(waits.filter((s) => s.decision.at !== r.decision.at)),
      })),
    };
  };
  return {
    orders: rows.length,
    hours: blocks.length,
    now: grade('now'),
    later: grade('later'),
    always: compare('always'),
    value: compare('value'),
    robust: compare('robust'),
  };
}

/** Preserve native purchase histories. Force an actual settled balance sale
 * to miss only in a separate fork. No altered receipt enters another grant. */
export function feecoverForks() {
  const { older, recent } = comparisonPanels('smart-ten-forward');
  assert.equal(panelDigest(older), '25d017c90a6998335896b8b2acfa2b40ff790da020edf5168f8ec0895602e9e9');
  assert.equal(panelDigest(recent), '15ab7fd830e7f29d67e2fa70ba7b3305a7686d11933121d7d2d7927db3510dcd');
  assert.equal(recent.timestamps.at(-1), Date.UTC(2026, 11, 16, 6));
  const rates = { ...smartTenForwardObservation().fees, slippagePercent: '0.5' };
  const strategy = validationCandidate('smart-v22');
  const grants = Object.entries({ older, recent })
    .flatMap(([panel, m]) =>
      calendar(m).map(({ index, phase }) => ({
        panel,
        phase,
        startMs: m.timestamps[index],
        market: boundedMarket(m, index - PRIOR, index + HOURS),
        check: launchReview(boundedMarket(m, index - PRIOR, index + 1), strategy, rates),
      }))
    )
    .filter((g) => g.check.rejection === undefined);
  assert.equal(grants.length, 117);
  return withFeecoverLedger((run: Run) => {
    const rows = [25, 33, 50, 75, 100].flatMap((depth) => {
      const history = new GrantHistory();
      return grants.flatMap(({ panel, phase, startMs, market, check }) => {
        assert(check.rejection === undefined);
        const chain = history.open(panel, phase, 'depth' + depth, startMs);
        const play = (
          forced?: number,
          feecoverAudit?: { wait: boolean; at: number; observeAfter?: number },
          miss?: number
        ) => {
          const byClose = new Map<number, { failed: true }>();
          if (forced !== undefined) byClose.set(forced, { failed: true });
          if (miss !== undefined) byClose.set(miss, { failed: true });
          const orders: Order[] = [];
          const options = {
            production: {
              grantHours: HOURS,
              quoteMinute: 0,
              inclusionMinutes: 60,
              byClose,
            } as const,
            fillSlippageBps: 50n,
            exitDepthPercent: BigInt(depth),
            impactLimit: BigInt(check.impactLimit),
            opportunity: true,
            conservativeMarks: true,
            bidObservations: chain.history,
            observeOpportunity: (o: Order) => orders.push(o),
            feecoverAudit,
          };
          const account = run(market, strategy, PRIOR, PRIOR + HOURS, rates, undefined, options);
          const receipts: Receipt[] = [...account.fills, ...(account.failedFills ?? [])].sort(
            (a, b) => a.timestamp - b.timestamp
          );
          return { account, orders, receipts };
        };
        const original = play();
        chain.close(original.account);
        const credit: Credit = (time, sold, amount, sign) => {
          const i = market.timestamps.indexOf(time);
          assert(i >= PRIOR && i < PRIOR + HOURS);
          const x = (market.xorReserves[i] * BigInt(depth)) / 100n,
            t = (market.tokenReserves[i] * BigInt(depth)) / 100n;
          if (sign) assert(19n * amount <= t + sold);
          return quotedCredit('sell', amount, (x * t) / (t + sold), t + sold, units(rates.sellSwapFeePercent), 50n);
        };
        const assess = (source: typeof original, forced?: number) => {
          feecoverDecisions('feecover', startMs, source.orders, source.account.fills, source.account.failedFills ?? []);
          return source.orders.flatMap((o) => {
            const e = o.feecover;
            if (!e || (forced !== undefined && (e.at <= forced + HOUR || e.kind !== 'balance'))) return [];
            const at = e.at;
            const grant = (s: typeof source) => {
              const { cash, marked, fees, drawdown, fills, failures, unsold } = executionResult(s.account);
              return {
                cashXor: xor(cash),
                markedXor: xor(marked),
                feesXor: xor(fees),
                drawdownBps: Number(drawdown),
                fills,
                failures,
                unsold,
              };
            };
            const evaluate = (wait: boolean) => {
              const ordinary = play(forced, { at, wait });
              assert.deepEqual(
                ordinary.orders.filter((r) => r.at < at),
                source.orders.filter((r) => r.at < at)
              );
              assert.deepEqual(
                ordinary.receipts.filter((r) => r.timestamp < at),
                source.receipts.filter((r) => r.timestamp < at)
              );
              const order = ordinary.orders.find((r) => r.at === at);
              assert.deepEqual(order?.feecover, e);
              assert.equal(order?.action, wait ? 'wait' : 'submit');
              assert.equal(ordinary.receipts.filter((r) => r.quotedAt === at).length, wait ? 0 : 1);
              if (e.wait === wait) assert.deepEqual(ordinary.receipts, source.receipts);
              const missed = firstSettlement(e, ordinary);
              if (missed === null)
                return {
                  ...feeOutcome(e, ordinary, credit),
                  additional: null,
                  grant: { ordinary: grant(ordinary), stress: grant(ordinary) },
                };
              const stress = play(forced, { at, wait }, missed);
              const scan = play(forced, { at, wait, observeAfter: missed }, missed);
              const result = feeOutcome(e, ordinary, credit, { stress, scan });
              // Conditional diagnostic only. Select on ordinary profit after replay.
              const fill = result.ordinary.profit ? firstSettlement(e, ordinary, true) : null;
              const removal =
                fill === null || fill === missed
                  ? result
                  : feeOutcome(
                      e,
                      ordinary,
                      credit,
                      {
                        stress: play(forced, { at, wait }, fill),
                        scan: play(forced, { at, wait, observeAfter: fill }, fill),
                      },
                      true
                    );
              if (result.ordinary.profit) assert(fill !== null && removal.firstResult === 'fill');
              const additional = fill === null ? null : { at: fill, stress: removal.stress, scan: removal.scan };
              return { ...result, additional, grant: { ordinary: grant(ordinary), stress: grant(stress) } };
            };
            const now = evaluate(false),
              later = evaluate(true);
            assert(now.ordinary.first === 0 && (later.ordinary.first === null || later.ordinary.first > 0));
            return [{ panel, phase, startMs, depth, forced: forced ?? null, decision: e, now, later }];
          });
        };
        const normal = assess(original);
        const partial = original.account.fills.find((r) => r.side === 'sell' && r.partial);
        const forceAt =
          partial && original.receipts.find((r) => r.quotedAt! > partial.timestamp && r.side === 'sell')?.quotedAt;
        if (depth > 33 || forceAt === undefined) return normal;
        const stressed = play(forceAt);
        assert.deepEqual(
          stressed.orders.filter((r) => r.at <= forceAt),
          original.orders.filter((r) => r.at <= forceAt)
        );
        assert.deepEqual(
          stressed.receipts.filter((r) => r.timestamp <= forceAt),
          original.receipts.filter((r) => r.timestamp <= forceAt)
        );
        assert(stressed.receipts.some((r) => r.quotedAt === forceAt && 'reason' in r && r.reason === 'failed'));
        return [...normal, ...assess(stressed, forceAt)];
      });
    });
    const summarize = (forced: boolean) => {
      const sample = rows.filter((r) => (r.forced !== null) === forced);
      return {
        all: gradeFeecover(sample),
        primary: gradeFeecover(sample.filter((r) => !r.phase)),
        whole: gradeFeecover(sample.filter((r) => r.decision.kind === 'whole')),
        balance: gradeFeecover(sample.filter((r) => r.decision.kind === 'balance')),
        byDepth: [25, 33, 50, 75, 100]
          .filter((d) => !forced || d <= 33)
          .map((depth) => ({ depth, ...gradeFeecover(sample.filter((r) => r.depth === depth)) })),
      };
    };
    return { ordinary: summarize(false), stress: summarize(true), rows };
  }, 'feecover');
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  assert.equal(process.argv.length, 2);
  console.log(JSON.stringify(feecoverForks(), null, 2));
}
