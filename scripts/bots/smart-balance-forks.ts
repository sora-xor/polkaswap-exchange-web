/** Independent post-score audit. Reprice real ledger signatures and force a
 * single failed balance receipt on a separate copy of each staged account.
 * Run smart-balance-forks.ts > forks.json inside the frozen replay tree. */
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import { salePortion, stressedExitFloor } from '@/features/bot-trading/quote-target';
import { withBalanceLedger } from './smart-balance-ledger';
import type { BalanceEvent } from './smart-balance-rule';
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

type Run = Parameters<Parameters<typeof withBalanceLedger>[0]>[0];
type Receipt = { side: 'buy' | 'sell'; quotedAt?: number; timestamp: number; fee: string } & (
  { reason: string } | { input: string; output: string; partial?: boolean; roundTripNetXor?: string }
);
type Quote = Pick<OpportunityEvent, 'at' | 'side' | 'action' | 'input' | 'minimum' | 'fee' | 'originalTarget'>;
type Terms = Pick<BalanceEvent, 'at' | 'held' | 'basis' | 'failed' | 'fee' | 'remainingMs'>;
type Step = {
  hour: number;
  balance: boolean;
  inputDai: string;
  minimumXor: string;
  targetXor: string;
  inclusionXor: string | null;
  state: 'paid miss' | 'forced miss' | 'filled' | 'pending';
  cashXor: string;
  heldDai: string;
};

/** Follow only the purchase that is open at the sizing decision. Validate
 * the credit and allocated floor, settle independently, and count fees once.
 * An unresolved balance can have positive cash but cannot be profitable. */
export function balanceReceipts(
  e: Terms,
  buyFee: bigint,
  quotes: readonly Quote[],
  receipts: readonly Receipt[],
  credit: (time: number, sold: bigint, input: bigint, signing: boolean) => bigint,
  forceAt?: number
) {
  const heldAtStart = BigInt(e.held),
    basis = BigInt(e.basis),
    fee = BigInt(e.fee),
    limit = e.at + e.remainingMs;
  const stress = stressedExitFloor(basis - buyFee, buyFee);
  let held = heldAtStart,
    unpaid = BigInt(e.failed),
    cash = -basis - unpaid,
    next = 0,
    previous = e.at - 1;
  let firstBalance: number | null = null,
    firstBalanceMiss = false,
    firstFill = false,
    parts = 0,
    misses = 0,
    balanceMisses = 0,
    time = e.remainingMs;
  const attempts: Step[] = [];
  const settled = receipts.filter((r) => r.timestamp > e.at);
  for (const order of quotes) {
    if (order.at < e.at || order.action !== 'submit') continue;
    if (!held) break;
    const input = BigInt(order.input),
      minimum = BigInt(order.minimum),
      target = BigInt(order.originalTarget!);
    const sold = heldAtStart - held;
    assert(order.side === 'sell' && order.at > previous && order.at < limit && BigInt(order.fee) === fee);
    assert(input > 0n && input <= held && minimum >= target && target > 0n);
    if (sold || input < held) assert(minimum >= salePortion(stress, input, heldAtStart) + fee + unpaid);
    assert.equal(minimum, credit(order.at, sold, input, true));
    const hour = (order.at - e.at) / HOUR;
    assert(Number.isInteger(hour) && (attempts.length || (!hour && input < held)));
    const r = settled[next++];
    const pending = order.at + HOUR >= limit;
    assert.equal(!r, pending);
    const output = pending ? null : credit(order.at + HOUR, sold, input, false);
    const forced = order.at === forceAt;
    let state: Step['state'] = 'pending';
    if (r && output !== null) {
      assert(r.side === 'sell' && r.quotedAt === order.at && r.timestamp === order.at + HOUR && units(r.fee) === fee);
      previous = r.timestamp;
      if (sold && firstBalance === null) firstBalance = hour;
      assert.equal('reason' in r, forced || output < minimum);
      cash -= fee;
      if ('reason' in r) {
        assert.equal(r.reason, forced ? 'failed' : 'slippage');
        state = forced ? 'forced miss' : 'paid miss';
        misses++;
        if (sold) balanceMisses++;
        if (firstBalance === hour) firstBalanceMiss = true;
        unpaid += fee;
      } else {
        state = 'filled';
        assert.equal(units(r.input), input);
        assert.equal(units(r.output), output);
        held -= input;
        cash += output;
        parts++;
        if (!hour) firstFill = true;
        unpaid = 0n;
        assert.equal(!!r.partial, !!held);
        if (!held) {
          time = r.timestamp - e.at;
          if (r.roundTripNetXor !== undefined) assert.equal(units(r.roundTripNetXor), cash);
        }
      }
    }
    attempts.push({
      hour,
      balance: !!sold,
      inputDai: xor(input),
      minimumXor: xor(minimum),
      targetXor: xor(target),
      inclusionXor: output === null ? null : xor(output),
      state,
      cashXor: xor(cash),
      heldDai: xor(held),
    });
    if (pending) break;
  }
  assert(attempts.length && (!held || next >= settled.length));
  if (forceAt !== undefined)
    assert(firstBalance !== null && e.at + firstBalance * HOUR === forceAt && firstBalanceMiss);
  const profit = !held && cash > 0n;
  return {
    firstFill,
    staged: parts > 0 && (!!held || parts > 1),
    firstBalance,
    firstBalanceMiss,
    closed: !held,
    profit,
    recovered: firstBalanceMiss && profit,
    parts,
    misses,
    balanceMisses,
    failedFeesXor: xor(fee * BigInt(misses)),
    balanceFeesXor: xor(fee * BigInt(balanceMisses)),
    cashXor: xor(cash),
    heldDai: xor(held),
    msToCloseOrLimit: time,
    attempts,
  };
}

type Outcome = ReturnType<typeof balanceReceipts>;
type Result = { ordinary: Outcome; stress: Outcome };
type Pair = { at: number; forecast: BalanceEvent['forecast']; base: Result; alternative: Result; selected: Result };

/** Grade all orders and give each distinct decision hour equal weight.
 * Conditional recovery only uses cases with a first balance miss. */
export function gradeBalances(rows: readonly Pair[]) {
  const blocks = Array.from(Map.groupBy(rows, (r) => r.at).values());
  const mean = (g: Pair[][], f: (r: Pair) => bigint) =>
    g.reduce((s, b) => s + b.reduce((a, r) => a + f(r), 0n) / BigInt(b.length), 0n) / BigInt(g.length);
  const grade = (g: Pair[][], arm: 'base' | 'alternative' | 'selected', mode: keyof Result) => {
    if (!g.length) return null;
    const obs = (r: Pair) => r[arm][mode];
    const estimate = (r: Pair) =>
      r.forecast[mode][arm === 'selected' ? (r.forecast.robust ? 'alternative' : 'base') : arm]!;
    const score = (get: (r: Pair) => number, test: (r: Pair) => boolean, sample = g) => {
      if (!sample.length) return null;
      const p = (r: Pair) => BigInt(get(r)),
        y = (r: Pair) => (test(r) ? 10000n : 0n);
      return {
        orders: sample.flat().length,
        expectedBps: Number(mean(sample, p)),
        observedBps: Number(mean(sample, y)),
        brier: Number(mean(sample, (r) => (p(r) - y(r)) ** 2n)) / 1e8,
      };
    };
    const recoveries = g
      .map((b) => b.filter((r) => obs(r).firstBalanceMiss && estimate(r).recoveryGivenMissBps !== null))
      .filter((b) => b.length);
    return {
      firstFill: score(
        (r) => estimate(r).firstFillBps,
        (r) => obs(r).firstFill
      ),
      firstBalance: score(
        (r) => estimate(r).balanceReceiptBps,
        (r) => obs(r).firstBalance !== null
      ),
      firstBalanceMiss: score(
        (r) => estimate(r).balanceMissBps,
        (r) => obs(r).firstBalanceMiss
      ),
      closed: score(
        (r) => estimate(r).closedBps,
        (r) => obs(r).closed
      ),
      profit: score(
        (r) => estimate(r).profitBps,
        (r) => obs(r).profit
      ),
      recovered: score(
        (r) => estimate(r).recoveredBps,
        (r) => obs(r).recovered
      ),
      recoveryGivenMiss: score(
        (r) => estimate(r).recoveryGivenMissBps!,
        (r) => obs(r).profit,
        recoveries
      ),
      predictedCashXor: xor(mean(g, (r) => BigInt(estimate(r).cash))),
      cashXor: xor(mean(g, (r) => units(obs(r).cashXor))),
      predictedFeesXor: xor(mean(g, (r) => BigInt(estimate(r).balanceFees))),
      balanceFeesXor: xor(mean(g, (r) => units(obs(r).balanceFeesXor))),
      deltaXor: xor(mean(g, (r) => units(obs(r).cashXor) - units(r.base[mode].cashXor))),
      deltaHeldDai: xor(mean(g, (r) => units(obs(r).heldDai) - units(r.base[mode].heldDai))),
    };
  };
  const all = (g: Pair[][], mode: keyof Result) => ({
    base: grade(g, 'base', mode),
    alternative: grade(g, 'alternative', mode),
    selected: grade(g, 'selected', mode),
  });
  const report = (mode: keyof Result) => ({
    byOrder: all(
      rows.map((r) => [r]),
      mode
    ),
    byHour: all(blocks, mode),
    omitHour:
      blocks.length < 2
        ? []
        : blocks.map((b) => {
            const others = blocks.filter((group) => b !== group);
            const delta = (arm: 'alternative' | 'selected') =>
              xor(mean(others, (r) => units(r[arm][mode].cashXor) - units(r.base[mode].cashXor)));
            return { at: b[0].at, alternative: delta('alternative'), selected: delta('selected') };
          }),
  });
  return { orders: rows.length, hours: blocks.length, ordinary: report('ordinary'), stress: report('stress') };
}

/** Hold receipt history fixed at Replacement for every fork. Assert that
 * no input, order or settled amount changed before this sizing decision. */
export function balanceForks() {
  const { older, recent } = comparisonPanels('smart-ten-forward');
  assert.equal(panelDigest(older), '25d017c90a6998335896b8b2acfa2b40ff790da020edf5168f8ec0895602e9e9');
  assert.equal(panelDigest(recent), '15ab7fd830e7f29d67e2fa70ba7b3305a7686d11933121d7d2d7927db3510dcd');
  assert.equal(recent.timestamps.at(-1), Date.UTC(2026, 11, 16, 6));
  const rates = { ...smartTenForwardObservation().fees, slippagePercent: '0.5' };
  const strategy = validationCandidate('smart-v22');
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
    .filter((s) => s.check.rejection === undefined);
  assert.equal(launches.length, 117);
  const compare = (base: Run, size: Run, select: Run, depth: number) => {
    const history = new GrantHistory();
    const rows = launches.flatMap(({ panel, phase, startMs, market, check }) => {
      assert(check.rejection === undefined);
      const chain = history.open(panel, phase, 'depth' + depth, startMs);
      const replay = (run: Run, forceAt?: number) => {
        const quotes: OpportunityEvent[] = [],
          decisions: BalanceEvent[] = [];
        const options = {
          production: {
            grantHours: HOURS,
            quoteMinute: 0,
            inclusionMinutes: 60,
            ...(forceAt !== undefined && { byClose: new Map([[forceAt, { failed: true }]]) }),
          } as const,
          fillSlippageBps: 50n,
          exitDepthPercent: BigInt(depth),
          impactLimit: BigInt(check.impactLimit),
          opportunity: true,
          conservativeMarks: true,
          bidObservations: chain.history,
          observeOpportunity: (q: OpportunityEvent) => quotes.push(q),
          observeBalance: (e: BalanceEvent) => decisions.push(e),
        };
        const account = run(market, strategy, PRIOR, PRIOR + HOURS, rates, undefined, options);
        const receipts: Receipt[] = [...account.fills, ...(account.failedFills ?? [])].sort(
          (a, b) => a.timestamp - b.timestamp
        );
        assert(decisions.length <= 1);
        return { account, receipts, quotes, event: decisions[0] };
      };
      const original = replay(base),
        alternative = replay(size);
      chain.close(original.account);
      const event = alternative.event;
      if (!event) {
        assert.deepEqual(original.receipts, alternative.receipts);
        return [];
      }
      const selected = replay(select);
      const { at, forecast } = event;
      assert.equal(event.remainingMs, startMs + HOURS * HOUR - at);
      assert.equal(event.selected, forecast.proposed);
      assert.deepEqual(selected.event.forecast, forecast);
      assert.equal(selected.event.selected, forecast.robust ? forecast.proposed : event.first);
      const earlier = original.receipts.filter((f) => f.timestamp < at);
      const buy = earlier.find((f) => f.side === 'buy' && 'output' in f);
      assert(buy && 'output' in buy && units(buy.output) === BigInt(event.held));
      assert.equal(units(buy.input) + units(buy.fee), BigInt(event.basis));
      const credit = (time: number, sold: bigint, amount: bigint, signing: boolean) => {
        const i = market.timestamps.indexOf(time);
        assert(i >= PRIOR);
        const x = (market.xorReserves[i] * BigInt(depth)) / 100n,
          t = (market.tokenReserves[i] * BigInt(depth)) / 100n;
        if (signing) assert(19n * amount <= t + sold);
        return quotedCredit('sell', amount, (x * t) / (t + sold), t + sold, units(rates.sellSwapFeePercent), 50n);
      };
      const settle = (r: typeof original, run: Run, input: string, minimum: string) => {
        assert.deepEqual(
          r.quotes.filter((q) => q.at < at),
          original.quotes.filter((q) => q.at < at)
        );
        assert.deepEqual(
          r.receipts.filter((f) => f.timestamp < at),
          earlier
        );
        const order = r.quotes.find((q) => q.at === at);
        assert(
          order &&
            order.action === 'submit' &&
            order.side === 'sell' &&
            order.input === input &&
            order.minimum === minimum
        );
        const label = (ledger: typeof original, forced?: number) =>
          balanceReceipts(event, units(buy.fee), ledger.quotes, ledger.receipts, credit, forced);
        const ordinary = label(r);
        if (ordinary.firstBalance === null) return { ordinary, stress: ordinary };
        const forceAt = at + ordinary.firstBalance * HOUR;
        const fork = replay(run, forceAt);
        assert.deepEqual(fork.event, r.event);
        assert.deepEqual(
          fork.quotes.filter((q) => q.at <= forceAt),
          r.quotes.filter((q) => q.at <= forceAt)
        );
        assert.deepEqual(
          fork.receipts.filter((f) => f.timestamp <= forceAt),
          r.receipts.filter((f) => f.timestamp <= forceAt)
        );
        const stress = label(fork, forceAt);
        if (ordinary.firstBalanceMiss) {
          const replaceReason = (s: Outcome) => ({
            ...s,
            attempts: s.attempts.map((a) => (a.state === 'forced miss' ? { ...a, state: 'paid miss' } : a)),
          });
          assert.deepEqual(replaceReason(stress), ordinary);
        }
        return { ordinary, stress };
      };
      const native = settle(original, base, event.first, event.credit);
      const sized = settle(alternative, size, event.selected, event.selectedCredit);
      const chosen = settle(selected, select, selected.event.selected, selected.event.selectedCredit);
      assert.deepEqual(chosen, forecast.robust ? sized : native);
      if (!forecast.changed) assert.deepEqual(sized, native);
      return [
        {
          panel,
          phase,
          startMs,
          at,
          forecast,
          heldDai: xor(BigInt(event.held)),
          originalDai: xor(BigInt(event.first)),
          proposedDai: xor(BigInt(event.selected)),
          basisXor: xor(BigInt(event.basis)),
          priorFailedXor: xor(BigInt(event.failed)),
          remainingMs: event.remainingMs,
          base: native,
          alternative: sized,
          selected: chosen,
        },
      ];
    });
    return {
      depth,
      all: gradeBalances(rows),
      changed: gradeBalances(rows.filter((r) => r.forecast.changed)),
      robust: gradeBalances(rows.filter((r) => r.forecast.robust)),
      rows,
    };
  };
  return withReplacementLedger(
    (base) =>
      withBalanceLedger(
        (size) => withBalanceLedger((select) => [25, 33].map((depth) => compare(base, size, select, depth)), 'balance'),
        'balanceFees'
      ),
    'replacement'
  );
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  assert.equal(process.argv.length, 2);
  console.log(JSON.stringify(balanceForks(), null, 2));
}
