/** Post-score counterfactuals for the pinned development panels. Run
 * smart-lastchance-forks.ts > forks.json in the archived replay snapshot. */
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import { quotedCredit } from './smart-cadence-audit';
import { executionResult } from './smart-execution';
import { lastchanceDecisions } from './smart-lastchance-depth';
import { withLastchanceLedger } from './smart-lastchance-ledger';
import type { LastchanceEvent } from './smart-lastchance-rule';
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

type Run = Parameters<Parameters<typeof withLastchanceLedger>[0]>[0];
type Action = 'submit' | 'wait' | 'observe';
type Order = OpportunityEvent & { lastchance?: LastchanceEvent };
type Receipt = { side: 'buy' | 'sell'; quotedAt?: number; timestamp: number; fee: string } & (
  { reason: string } | { input: string; output: string; partial?: boolean; roundTripNetXor?: string }
);
type Terms = Pick<
  LastchanceEvent,
  'at' | 'held' | 'fee' | 'remainingMs' | 'basis' | 'original' | 'proceeds' | 'failed'
>;
type Credit = (at: number, sold: bigint, input: bigint, sign: boolean) => bigint;

/** The observer skips every eligible sale. Independently test the original
 * signed amount against the next book, without inventing failed fees.
 * Exclude smaller signatures and receipts beyond the grant. */
export function laterSales(e: Terms, offers: readonly Order[], credit: Credit) {
  const held = BigInt(e.held),
    sold = BigInt(e.original) - held;
  const hurdle = BigInt(e.basis) + BigInt(e.failed) + BigInt(e.fee) - BigInt(e.proceeds);
  const offersAfter = offers.filter((o) => o.at > e.at);
  let full = 0,
    pending = 0,
    misses = 0,
    unprofitable = 0;
  const profitable: number[] = [];
  // Post-score sensitivity only. Hold each observed signature fixed, subtract
  // one more paid fee and separately exclude the hour blocked by a receipt.
  let best: bigint | null = null,
    afterFee = 0,
    afterReceipt = 0;
  const firstInclusion = (offersAfter[0]?.at ?? e.at + e.remainingMs) + HOUR;
  for (const o of offersAfter) {
    assert(o.action === 'wait' && o.side === 'sell' && o.at < e.at + e.remainingMs && BigInt(o.fee) === BigInt(e.fee));
    const input = BigInt(o.input);
    assert(input > 0n && input <= held);
    const minimum = credit(o.at, sold, input, true);
    assert(minimum === BigInt(o.minimum) && minimum >= BigInt(o.originalTarget!));
    if (input !== held) continue;
    full++;
    if (o.at + HOUR >= e.at + e.remainingMs) {
      pending++;
      continue;
    }
    const received = credit(o.at + HOUR, sold, input, false);
    if (received < minimum) misses++;
    else if (received <= hurdle) unprofitable++;
    else {
      profitable.push((o.at - e.at) / HOUR);
      const net = received - hurdle;
      if (best === null || net > best) best = net;
      if (net > BigInt(e.fee)) {
        afterFee++;
        if (o.at > firstInclusion) afterReceipt++;
      }
    }
  }
  return {
    full,
    smaller: offersAfter.length - full,
    pending,
    misses,
    unprofitable,
    profitable: profitable.length,
    headroom: { bestNetXor: best === null ? null : xor(best), afterFee, afterReceipt },
    firstHour: profitable.at(0) ?? null,
    lastHour: profitable.at(-1) ?? null,
  };
}

/** Independently charge every settled attempt until this purchase closes.
 * A later buy is outside this comparison. The first successful partial
 * receipt cannot itself count as a closed lot. */
export function retryLot(e: Terms, orders: readonly Order[], receipts: readonly Receipt[], credit: Credit) {
  let held = BigInt(e.held),
    cash = BigInt(e.proceeds) - BigInt(e.basis) - BigInt(e.failed);
  let misses = 0,
    partial = 0,
    time = e.remainingMs,
    first: number | null = null;
  const ledger = receipts.filter((r) => r.timestamp >= e.at);
  let i = 0,
    previous = e.at - 1;
  for (const o of orders) {
    if (o.at < e.at || !held || o.action !== 'submit') continue;
    const amount = BigInt(o.input),
      sold = BigInt(e.original) - held,
      fee = BigInt(o.fee);
    assert(o.side === 'sell' && amount > 0n && amount <= held && fee === BigInt(e.fee) && o.at > previous);
    const minimum = credit(o.at, sold, amount, true);
    assert(minimum === BigInt(o.minimum) && minimum >= BigInt(o.originalTarget!));
    first ??= (o.at - e.at) / HOUR;
    const r = ledger[i++];
    if (o.at + HOUR >= e.at + e.remainingMs) {
      assert(!r);
      break;
    }
    assert(r && r.quotedAt === o.at && r.side === 'sell' && r.timestamp === o.at + HOUR && units(r.fee) === fee);
    previous = r.timestamp;
    const received = credit(r.timestamp, sold, amount, false);
    assert.equal('reason' in r, received < minimum);
    cash -= fee;
    if ('reason' in r) {
      misses++;
      continue;
    }
    assert(units(r.input) === amount && units(r.output) === received);
    cash += received;
    held -= amount;
    assert.equal(!!r.partial, held > 0n);
    if (held) partial++;
    else {
      time = r.timestamp - e.at;
      if (r.roundTripNetXor !== undefined) assert.equal(units(r.roundTripNetXor), cash);
    }
  }
  if (held) assert(i >= ledger.length);
  return {
    first,
    partial,
    misses,
    failedXor: xor(BigInt(e.fee) * BigInt(misses)),
    closed: !held,
    profit: !held && cash > 0n,
    cashXor: xor(cash),
    heldDai: xor(held),
    timeMs: time,
  };
}
type Pair = {
  decision: LastchanceEvent;
  now: ReturnType<typeof retryLot>;
  later: ReturnType<typeof retryLot>;
  scan: ReturnType<typeof laterSales>;
};

/** Grade unconditional last-exit probabilities, including current misses.
 * For hourly scores give each distinct market hour one vote across all
 * starts and depths. Unsupported forecasts remain in economic results. */
export function gradeLastchance(rows: readonly Pair[]) {
  const blocks = Array.from(Map.groupBy(rows, (r) => r.decision.at).values());
  const immediate = (r: Pair) => r.now.profit && r.now.timeMs === HOUR;
  const last = (r: Pair) => immediate(r) && r.scan.firstHour === null;
  const lost = (r: Pair) => immediate(r) && !r.later.profit;
  const rescued = (r: Pair) => !r.now.profit && r.later.profit;
  const score = (groups: Pair[][]) => {
    const grade = (
      key: 'lastBps' | 'immediateBps' | 'nextBps' | 'lostBps' | 'rescuedBps' | 'lastGivenFillBps',
      label: (r: Pair) => boolean
    ) => {
      const sample = groups
        .map((g) => g.filter((r) => r.decision.forecast[key] !== null && (key !== 'lastGivenFillBps' || immediate(r))))
        .filter((g) => g.length);
      if (!sample.length) return null;
      const mean = (f: (r: Pair) => bigint) =>
        sample.reduce((s, g) => s + g.reduce((n, r) => n + f(r), 0n) / BigInt(g.length), 0n) / BigInt(sample.length);
      const p = (r: Pair) => BigInt(r.decision.forecast[key]!),
        y = (r: Pair) => (label(r) ? 10000n : 0n);
      return {
        orders: sample.flat().length,
        groups: sample.length,
        expectedBps: Number(mean(p)),
        observedBps: Number(mean(y)),
        brier: Number(mean((r) => (p(r) - y(r)) ** 2n)) / 1e8,
      };
    };
    return {
      immediate: grade('immediateBps', immediate),
      next: grade('nextBps', (r) => r.scan.firstHour !== null),
      last: grade('lastBps', last),
      conditional: grade('lastGivenFillBps', last),
      lost: grade('lostBps', lost),
      rescued: grade('rescuedBps', rescued),
    };
  };
  const compare = (key: 'always' | 'value' | 'robust') => {
    const waits = rows.filter((r) => key === 'always' || r.decision[key]);
    const total = (rs: readonly Pair[]) => ({
      waits: rs.length,
      last: rs.filter(last).length,
      lost: rs.filter(lost).length,
      rescued: rs.filter(rescued).length,
      closures: rs.reduce((n, r) => n + Number(r.later.closed) - Number(r.now.closed), 0),
      failures: rs.reduce((n, r) => n + r.later.misses - r.now.misses, 0),
      cashDeltaXor: xor(rs.reduce((n, r) => n + units(r.later.cashXor) - units(r.now.cashXor), 0n)),
    });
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
    immediate: rows.filter(immediate).length,
    last: rows.filter(last).length,
    lost: rows.filter(lost).length,
    rescued: rows.filter(rescued).length,
    byOrder: score(rows.map((r) => [r])),
    byHour: score(blocks),
    always: compare('always'),
    value: compare('value'),
    robust: compare('robust'),
  };
}

/** Preserve native purchase histories. Force an actual settled balance sale
 * to miss only in a separate fork. No altered receipt enters another grant. */
export function lastchanceForks() {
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
  return withLastchanceLedger((run: Run) => {
    const rows = [25, 33, 50, 75, 100].flatMap((depth) => {
      const history = new GrantHistory();
      return grants.flatMap(({ panel, phase, startMs, market, check }) => {
        assert(check.rejection === undefined);
        const chain = history.open(panel, phase, 'depth' + depth, startMs);
        const play = (forced?: number, lastchanceAudit?: { action: Action; at: number }) => {
          const orders: Order[] = [];
          const options = {
            production: {
              grantHours: HOURS,
              quoteMinute: 0,
              inclusionMinutes: 60,
              ...(forced !== undefined && { byClose: new Map([[forced, { failed: true }]]) }),
            } as const,
            fillSlippageBps: 50n,
            exitDepthPercent: BigInt(depth),
            impactLimit: BigInt(check.impactLimit),
            opportunity: true,
            conservativeMarks: true,
            bidObservations: chain.history,
            observeOpportunity: (o: Order) => orders.push(o),
            lastchanceAudit,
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
          lastchanceDecisions(
            'lastchance',
            startMs,
            source.orders,
            source.account.fills,
            source.account.failedFills ?? []
          );
          return source.orders.flatMap((o) => {
            const e = o.lastchance;
            if (!e || (forced !== undefined && (e.at <= forced + HOUR || e.kind !== 'balance'))) return [];
            const at = e.at;
            const branch = (action: Action) => {
              const ledger = play(forced, { action, at });
              assert.deepEqual(
                ledger.orders.filter((r) => r.at < at),
                source.orders.filter((r) => r.at < at)
              );
              assert.deepEqual(
                ledger.receipts.filter((r) => r.timestamp < at),
                source.receipts.filter((r) => r.timestamp < at)
              );
              const order = ledger.orders.find((r) => r.at === at);
              assert.deepEqual(order?.lastchance, e);
              assert.equal(order?.action, action === 'submit' ? 'submit' : 'wait');
              assert.equal(ledger.receipts.filter((r) => r.quotedAt === at).length, action === 'submit' ? 1 : 0);
              return ledger;
            };
            const sign = branch('submit'),
              skip = branch('wait'),
              observer = branch('observe');
            assert.deepEqual((e.wait ? skip : sign).receipts, source.receipts);
            assert(!observer.receipts.some((r) => r.timestamp >= at));
            const now = retryLot(e, sign.orders, sign.receipts, credit);
            const later = retryLot(e, skip.orders, skip.receipts, credit);
            const scan = laterSales(e, observer.orders, credit);
            assert(now.first === 0 && (later.first === null || later.first > 0));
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
            return [
              {
                panel,
                phase,
                startMs,
                depth,
                forced: forced ?? null,
                decision: e,
                now,
                later,
                scan,
                grant: { now: grant(sign), later: grant(skip) },
              },
            ];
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
        all: gradeLastchance(sample),
        primary: gradeLastchance(sample.filter((r) => !r.phase)),
        whole: gradeLastchance(sample.filter((r) => r.decision.kind === 'whole')),
        balance: gradeLastchance(sample.filter((r) => r.decision.kind === 'balance')),
        byDepth: [25, 33, 50, 75, 100]
          .filter((d) => !forced || d <= 33)
          .map((depth) => ({ depth, ...gradeLastchance(sample.filter((r) => r.depth === depth)) })),
      };
    };
    return { ordinary: summarize(false), stress: summarize(true), rows };
  }, 'lastchance');
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  assert.equal(process.argv.length, 2);
  console.log(JSON.stringify(lastchanceForks(), null, 2));
}
