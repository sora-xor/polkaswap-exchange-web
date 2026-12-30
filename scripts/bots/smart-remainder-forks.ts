/** Post-score only. Run smart-remainder-forks.ts > forks.json in the pinned
 * snapshot. Compare the first decision using the same settled account prefix. */
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import { salePortion, stressedExitFloor } from '@/features/bot-trading/quote-target';
import { quotedCredit } from './smart-cadence-audit';
import { GrantHistory } from './smart-latency-history';
import type { OpportunityEvent } from './smart-opportunity-rule';
import { withRemainderLedger } from './smart-remainder-ledger';
import type { RemainderEvent } from './smart-remainder-rule';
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

type Run = Parameters<Parameters<typeof withRemainderLedger>[0]>[0];
type Receipt = { side: 'buy' | 'sell'; quotedAt?: number; timestamp: number; fee: string } & (
  { reason: string } | { input: string; output: string; partial?: boolean }
);
type State = Pick<RemainderEvent, 'at' | 'remainingMs' | 'held' | 'basis' | 'failed' | 'fee'>;

/** Settle just the current purchase. A first miss ends the sizing forecast,
 * while the full account can retry. Pending orders are never receipts. */
export function remainderLabel(e: State, first: bigint, signed: bigint, receipts: readonly Receipt[], day: boolean) {
  const expiry = e.at + e.remainingMs;
  const horizon = day ? Math.min(expiry, e.at + 25 * HOUR) : expiry;
  let held = BigInt(e.held),
    cash = -BigInt(e.basis) - BigInt(e.failed),
    misses = 0,
    failed = 0n,
    parts = 0,
    firstFill = false;
  let previous = e.at - 1,
    time = horizon - e.at;
  assert(first > 0n && first < held && signed > 0n && e.remainingMs > 6 * HOUR && receipts[0]?.quotedAt === e.at);
  for (const r of receipts) {
    assert(
      r.quotedAt !== undefined && r.quotedAt > previous && r.timestamp === r.quotedAt + HOUR && r.timestamp < expiry
    );
    if (r.timestamp > horizon) break;
    assert(r.side === 'sell' && units(r.fee) === BigInt(e.fee));
    previous = r.timestamp;
    cash -= units(r.fee);
    if ('reason' in r) {
      assert.equal(r.reason, 'slippage');
      misses++;
      failed += units(r.fee);
      if (day && r.quotedAt === e.at) break;
      continue;
    }
    const input = units(r.input),
      output = units(r.output);
    assert(input > 0n && input <= held && output > 0n);
    if (r.quotedAt === e.at) {
      assert(input === first && output >= signed);
      firstFill = true;
    }
    cash += output;
    held -= input;
    parts++;
    assert.equal(!!r.partial, held > 0n);
    if (!held) {
      time = r.timestamp - e.at;
      break;
    }
  }
  return {
    firstFill,
    closed: !held,
    profit: !held && cash > 0n,
    parts,
    misses,
    failedFeesXor: xor(failed),
    heldDai: xor(held),
    cashXor: xor(cash),
    msToCloseOrLimit: time,
  };
}
type Target = { at: number; credit: bigint; hurdle: bigint; partial: boolean; blocked: boolean };
type Order = Pick<OpportunityEvent, 'at' | 'side' | 'action' | 'input' | 'minimum'>;

/** Post-score explanation of the paid attempts and any balance that never
 * cleared. Inspect only actual evaluations made by the ledger. The closest
 * rejected full-balance quote need not be both funded and within impact. */
export function remainderAttempts(
  e: State,
  buyFee: bigint,
  targets: Target[],
  orders: Order[],
  receipts: Receipt[],
  credit: (at: number, sold: bigint, input: bigint) => bigint,
  otherSubmissions: ReadonlySet<number> = new Set<number>()
) {
  const original = BigInt(e.held),
    fee = BigInt(e.fee);
  const floor = stressedExitFloor(BigInt(e.basis) - buyFee, buyFee);
  let held = original,
    failed = BigInt(e.failed);
  const attempts: {
    hour: number;
    creditXor: string;
    targetXor: string;
    floorXor: string;
    inputDai: string;
    balanceDai: string;
    inclusionXor: string | null;
    status: 'fill' | 'miss' | 'pending';
  }[] = [];
  type Skipped = {
    hour: number;
    creditXor: string;
    targetXor: string;
    floorXor: string;
    gapXor: string;
    blocked: boolean;
  };
  const skippedWhenPeerSigned: Skipped[] = [];
  let closest: Skipped | null = null;
  let reviewed = 0;
  const byTime = new Map(orders.filter((o) => o.side === 'sell' && o.action === 'submit').map((o) => [o.at, o]));
  for (const t of targets) {
    if (t.at < e.at) continue;
    if (!held) break;
    const hour = (t.at - e.at) / HOUR;
    const order = byTime.get(t.at);
    const sold = original - held;
    if (!order && (!sold || t.partial)) continue;
    const input = order ? BigInt(order.input) : held;
    assert(input > 0n && input <= held && Number.isInteger(hour) && hour >= 0);
    assert.equal(t.credit, credit(t.at, sold, input));
    const required = salePortion(floor, input, original) + fee + failed;
    const level = { hour, creditXor: xor(t.credit), targetXor: xor(t.hurdle), floorXor: xor(required) };
    if (!order) {
      reviewed++;
      const gap = (required > t.hurdle ? required : t.hurdle) - t.credit;
      const skipped = { ...level, gapXor: xor(gap), blocked: t.blocked };
      if (otherSubmissions.has(t.at)) skippedWhenPeerSigned.push(skipped);
      if (!closest || gap < units(closest.gapXor)) closest = skipped;
      continue;
    }
    assert(!t.blocked && t.credit >= required && t.credit >= t.hurdle && BigInt(order.minimum) === t.credit);
    const r = receipts.find((a) => a.quotedAt === t.at);
    const pending = t.at + HOUR >= e.at + e.remainingMs;
    assert.equal(pending, !r);
    const output = pending ? null : credit(t.at + HOUR, sold, input);
    if (r && output !== null) {
      assert.equal('reason' in r, output < t.credit);
      if ('reason' in r) failed += fee;
      else {
        assert.equal(units(r.output), output);
        assert.equal(units(r.input), input);
        held -= input;
        failed = 0n;
      }
    }
    attempts.push({
      ...level,
      inputDai: xor(input),
      balanceDai: xor(held),
      inclusionXor: output === null ? null : xor(output),
      status: !r ? 'pending' : 'reason' in r ? 'miss' : 'fill',
    });
  }
  return { attempts, reviewed, closest, skippedWhenPeerSigned, heldDai: xor(held) };
}

type Outcome = ReturnType<typeof remainderLabel>;
type Results = { day: Outcome; expiry: Outcome };
type Pair = {
  at: number;
  forecast: RemainderEvent['forecast'];
  base: Results;
  alternative: Results;
  selected: Results;
};

/** Grade outcomes with one vote per approval and one vote per unique signing
 * hour. Average token amounts in codec units and keep unfilled lots in cash. */
export function gradeRemainders(rows: readonly Pair[]) {
  const supported = rows.filter((r) => r.forecast.base && r.forecast.alternative);
  const groups = Array.from(Map.groupBy(supported, (r) => r.at).values());
  const mean = (g: Pair[][], get: (r: Pair) => bigint) =>
    g.reduce((s, b) => s + b.reduce((t, r) => t + get(r), 0n) / BigInt(b.length), 0n) / BigInt(g.length);
  const grade = (g: Pair[][], arm: 'base' | 'alternative' | 'selected') => {
    if (!g.length) return null;
    const estimate = (r: Pair) =>
      (arm === 'selected' ? (r.forecast.robust ? r.forecast.alternative : r.forecast.base) : r.forecast[arm])!;
    const probability = (key: 'firstFill' | 'closed' | 'profit', field: 'firstFillBps' | 'closedBps' | 'profitBps') => {
      const p = (r: Pair) => BigInt(estimate(r)[field]);
      const y = (r: Pair) => (r[arm].day[key] ? 10000n : 0n);
      return {
        expectedBps: Number(mean(g, p)),
        observedBps: Number(mean(g, y)),
        brier: Number(mean(g, (r) => (p(r) - y(r)) ** 2n)) / 1e8,
      };
    };
    const actual = (period: 'day' | 'expiry') => ({
      cashXor: xor(mean(g, (r) => units(r[arm][period].cashXor))),
      failedFeesXor: xor(mean(g, (r) => units(r[arm][period].failedFeesXor))),
      heldDai: xor(mean(g, (r) => units(r[arm][period].heldDai))),
      msToCloseOrLimit: Number(mean(g, (r) => BigInt(r[arm][period].msToCloseOrLimit))),
      closedBps: Number(mean(g, (r) => (r[arm][period].closed ? 10000n : 0n))),
      profitBps: Number(mean(g, (r) => (r[arm][period].profit ? 10000n : 0n))),
      deltaXor: xor(mean(g, (r) => units(r[arm][period].cashXor) - units(r.base[period].cashXor))),
    });
    return {
      firstFill: probability('firstFill', 'firstFillBps'),
      closed: probability('closed', 'closedBps'),
      profit: probability('profit', 'profitBps'),
      expected: {
        cashXor: xor(mean(g, (r) => BigInt(estimate(r).cash))),
        failedFeesXor: xor(mean(g, (r) => BigInt(estimate(r).failedFees))),
        heldDai: xor(mean(g, (r) => BigInt(estimate(r).meanOpenDai))),
        msToCloseOrLimit: Number(mean(g, (r) => BigInt(estimate(r).msToCloseOrLimit))),
      },
      day: actual('day'),
      expiry: actual('expiry'),
    };
  };
  const all = (g: Pair[][]) => ({
    base: grade(g, 'base'),
    alternative: grade(g, 'alternative'),
    selected: grade(g, 'selected'),
  });
  return {
    orders: rows.length,
    supported: supported.length,
    hours: groups.length,
    byOrder: all(supported.map((r) => [r])),
    byHour: all(groups),
    omitHour:
      groups.length < 2 ? [] : groups.map((group) => ({ at: group[0].at, ...all(groups.filter((g) => g !== group)) })),
  };
}

/** Hold receipt history fixed at Replacement for every fork. Assert that
 * no input, order or settled amount changed before this sizing decision. */
export function remainderForks() {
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
      const replay = (run: Run) => {
        const quotes: OpportunityEvent[] = [],
          decisions: RemainderEvent[] = [],
          targets: Target[] = [];
        const options = {
          production: { grantHours: HOURS, quoteMinute: 0, inclusionMinutes: 60 } as const,
          fillSlippageBps: 50n,
          exitDepthPercent: BigInt(depth),
          impactLimit: BigInt(check.impactLimit),
          opportunity: true,
          conservativeMarks: true,
          bidObservations: chain.history,
          observeOpportunity: (q: OpportunityEvent) => quotes.push(q),
          observeRemainder: (e: RemainderEvent) => decisions.push(e),
          observeReplacement: (t: Target) => targets.push(t),
        };
        const account = run(market, strategy, PRIOR, PRIOR + HOURS, rates, undefined, options);
        const receipts: Receipt[] = [...account.fills, ...(account.failedFills ?? [])].sort(
          (a, b) => a.timestamp - b.timestamp
        );
        return { account, receipts, quotes, targets, event: decisions[0] };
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
      // Keep every skipped full-balance quote at which a paired account actually signed.
      const signatures = new Set(
        [original, alternative, selected].flatMap((r) =>
          r.quotes.filter((q) => q.at >= at && q.action === 'submit' && q.side === 'sell').map((q) => q.at)
        )
      );
      const settle = (r: typeof original, input: string, credit: string) => {
        assert.deepEqual(
          r.quotes.filter((q) => q.at < at),
          original.quotes.filter((q) => q.at < at)
        );
        const before = r.receipts.filter((f) => f.timestamp < at);
        assert.deepEqual(
          before,
          original.receipts.filter((f) => f.timestamp < at)
        );
        const buy = before.find((f) => f.side === 'buy' && 'output' in f);
        assert(buy && 'output' in buy && units(buy.output) === BigInt(event.held));
        assert.equal(units(buy.input) + units(buy.fee), BigInt(event.basis));
        const quote = r.quotes.find((q) => q.at === at);
        assert(
          quote &&
            quote.action === 'submit' &&
            quote.side === 'sell' &&
            quote.input === input &&
            quote.minimum === credit &&
            quote.fee === event.fee
        );
        const receipts = r.receipts.filter((f) => f.timestamp > at);
        const label = (day: boolean) => remainderLabel(event, BigInt(input), BigInt(credit), receipts, day);
        const expiry = label(false);
        const audit = remainderAttempts(
          event,
          units(buy.fee),
          r.targets,
          r.quotes,
          receipts,
          (time, sold, amount) => {
            const i = market.timestamps.indexOf(time);
            assert(i >= PRIOR);
            const x = (market.xorReserves[i] * BigInt(depth)) / 100n,
              t = (market.tokenReserves[i] * BigInt(depth)) / 100n;
            return quotedCredit('sell', amount, (x * t) / (t + sold), t + sold, units(rates.sellSwapFeePercent), 50n);
          },
          signatures
        );
        assert.equal(audit.heldDai, expiry.heldDai);
        assert.equal(audit.attempts.filter((a) => a.status === 'miss').length, expiry.misses);
        return { day: label(true), expiry, audit };
      };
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
          base: settle(original, event.first, event.credit),
          alternative: settle(alternative, event.selected, event.selectedCredit),
          selected: settle(selected, selected.event.selected, selected.event.selectedCredit),
        },
      ];
    });
    return {
      depth,
      all: gradeRemainders(rows),
      changed: gradeRemainders(rows.filter((r) => r.forecast.changed)),
      robust: gradeRemainders(rows.filter((r) => r.forecast.robust)),
      rows,
    };
  };
  return withReplacementLedger(
    (base) =>
      withRemainderLedger(
        (size) => withRemainderLedger((select) => [25, 33].map((d) => compare(base, size, select, d)), 'remainder'),
        'remainderSize'
      ),
    'replacement'
  );
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  assert.equal(process.argv.length, 2);
  console.log(JSON.stringify(remainderForks(), null, 2));
}
