/** Hindsight only. Reprice unsigned idle-group offers on isolated hourly books.
 * Changing the per-submission fee can change which sale is sent first. */
import assert from 'node:assert/strict';
import { priceCohortOrder } from './smart-cohort-book';
import { isolatedCycle, type idleOpportunities } from './smart-cycle-opportunity';
import { NETWORK, SELL_RATE } from './smart-dual-margin-model';
import { hurdle } from './smart-execution-research';
import { HOUR, HOURS, PRIOR, xor } from './smart-validation-replay';

type Groups = Parameters<typeof idleOpportunities>[0];
type Interval = { from: bigint; to: bigint };
type Windows = { dual: Interval[]; buffered: Interval[] };
type Tick = { out: bigint; impactOk: boolean };

/** Smaller integer bound, with no token conversion. */
const min = (a: bigint, b: bigint) => (a < b ? a : b);

/** Solve inclusive fee ranges after a filled purchase. Ticks begin at the
 * first possible sale and end at the last possible receipt. Each path stays
 * fixed until a budget or strict quote test changes. All false tests at the
 * lower endpoint remain false as the fee increases along that same path.
 * The extra charge is assessed on the same receipts and must fit the budget. */
export function saleFeeWindows(gross: bigint, available: bigint, minimum: bigint, ticks: readonly Tick[]) {
  assert(gross > 0n && minimum > 0n && available >= 0n && ticks.length >= 2 && ticks.every((t) => t.out >= 0n));
  const windows: Windows = { dual: [], buffered: [] };
  let actual: { cash: bigint; failures: number; reason: 'open' | 'closed' } | undefined;
  for (let from = 0n; from <= available / 2n;) {
    let to = available / 2n,
      previous = 0n,
      failures = 0,
      receipt = 0n;
    for (let j = 0; j + 1 < ticks.length; j++) {
      const paid = BigInt(failures + 2);
      if (paid * from > available) break;
      to = min(to, available / paid);
      const { out, impactOk } = ticks[j];
      const legal = impactOk && out > gross + paid * from;
      if (legal) to = min(to, (out - gross - 1n) / paid);
      const ready = legal && (!failures || (previous > 0n && out >= previous));
      previous = legal ? out : 0n;
      if (!ready) continue;
      const received = ticks[++j].out;
      if (received >= out) {
        receipt = received;
        break;
      }
      failures++;
      previous = 0n;
    }
    assert(to >= from);
    if (from <= NETWORK && NETWORK <= to) {
      actual = {
        cash: receipt - gross - BigInt(failures + (receipt ? 2 : 1)) * NETWORK,
        failures,
        reason: receipt ? 'closed' : 'open',
      };
    }
    if (receipt >= gross + minimum) {
      const slack = min(available, receipt - gross - minimum);
      for (const key of ['dual', 'buffered'] as const) {
        const cap = min(to, slack / BigInt(failures + (key === 'dual' ? 2 : 3)));
        if (from <= cap) windows[key].push({ from, to: cap });
      }
    }
    from = to + 1n;
  }
  return { windows, actual };
}

/** Test fee membership even when the set of winning fees has gaps. */
const covers = (ranges: Interval[], fee: bigint) => ranges.some(({ from, to }) => from <= fee && fee <= to);

/** Match the existing one-hour replay at its original charge and reuse its
 * bid validation. Pool output excludes the network charge at every fee. */
function reprice(d: Groups[number]['offers'][number], m: Groups[number]['market']): Windows {
  const reference = isolatedCycle(d, m);
  const gross = BigInt(d.gross),
    budget = BigInt(d.available);
  assert(budget >= 2n * NETWORK);
  const i = PRIOR + Math.floor((d.at - d.startMs) / HOUR),
    end = PRIOR + HOURS - 1;
  const last = i + Math.floor((m.timestamps[end] - d.at) / HOUR);
  const output = (j: number, side: 'buy' | 'sell', input: bigint) =>
    priceCohortOrder(
      { x: m.xorReserves[j], t: m.tokenReserves[j] },
      { kind: 'order', at: m.timestamps[j], input, side, fee: NETWORK, minimum: 1n, sold: 0n },
      { depth: 50, haircut: 50, sellRate: SELL_RATE }
    ).output;
  const held = output(i + 1, 'buy', (gross * 994n) / 1000n);
  assert.equal(held < BigInt(d.held), reference.reason === 'miss');
  if (reference.reason === 'miss') return { dual: [], buffered: [] };
  const ticks: Tick[] = [];
  for (let j = i + 2; j <= last; j++)
    ticks.push({ out: output(j, 'sell', held), impactOk: 19n * held <= m.tokenReserves[j] / 2n });
  const spot = (j: number) => ({ x: String(m.xorReserves[j]), t: String(m.tokenReserves[j]) });
  const minimum = hurdle({ initial: spot(PRIOR), end: spot(end) });
  const { windows, actual } = saleFeeWindows(gross, budget, minimum, ticks);
  const { cash, failures, reason, dual, buffered } = reference;
  assert.deepEqual(actual, { cash, failures, reason });
  assert.equal(covers(windows.dual, NETWORK), dual);
  assert.equal(covers(windows.buffered, NETWORK), buffered && BigInt(failures + 3) * NETWORK <= budget);
  return windows;
}

/** One offer hour can have multiple wallet sizes and clocks. Count it at most
 * once per fee by uniting all its overlapping or adjacent integer intervals. */
function union(ranges: Interval[]) {
  const result: Interval[] = [];
  for (const { from, to } of ranges.sort((a, b) => (a.from < b.from ? -1 : a.from > b.from ? 1 : 0))) {
    const prev = result.at(-1);
    if (!prev || from > prev.to + 1n) result.push({ from, to });
    else if (to > prev.to) prev.to = to;
  }
  return result;
}

/** Some lower fee loses but a higher fee wins, including a loss at zero. */
const nonmonotone = (ranges: Interval[]) => ranges.length > 1 || (ranges.length === 1 && ranges[0].from > 0n);

/** Count distinct hours simultaneously profitable at a single common fee.
 * Sweep exact boundaries since a median of individual maxima can overstate
 * coverage. Include hours with no feasible price in the denominator. */
function coverage(hours: Interval[][]) {
  const events = new Map<bigint, number>();
  for (const ranges of hours) {
    for (const { from, to } of ranges) {
      events.set(from, (events.get(from) ?? 0) + 1);
      events.set(to + 1n, (events.get(to + 1n) ?? 0) - 1);
    }
  }
  let count = 0,
    maxHours = 0,
    maxXor: string | null = null,
    coverHalfXor: string | null = null;
  for (const boundary of [...events.keys()].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))) {
    if (count > 0) maxXor = xor(boundary - 1n);
    if (2 * count >= hours.length) coverHalfXor = maxXor;
    count += events.get(boundary)!;
    maxHours = Math.max(maxHours, count);
  }
  assert(count === 0 && maxHours <= hours.length);
  const at = (fee: bigint) => hours.filter((ranges) => covers(ranges, fee)).length;
  return {
    atActual: at(NETWORK),
    atFivePercentSteps: Array.from({ length: 21 }, (_, i) => at((NETWORK * BigInt(i)) / 20n)),
    atHalf: at(NETWORK / 2n),
    atZero: at(0n),
    impossible: hours.filter((ranges) => !ranges.length).length,
    nonmonotone: hours.filter(nonmonotone).length,
    maxXor,
    coverHalfXor,
    maxHours,
  };
}

/** Report counterfactual opportunities per start and over distinct offer hours.
 * This optimistic union can use any eligible offer within an hour. Its first
 * nonmonotone example is selected in time order, independently of its payoff. */
export function idleFees(groups: Groups) {
  const summarize = (rows: Groups, hours: Windows[]) => ({
    groups: rows.length,
    withOffer: rows.filter((g) => g.offers.length).length,
    hours: hours.length,
    dual: coverage(hours.map((w) => w.dual)),
    buffered: coverage(hours.map((w) => w.buffered)),
  });
  const dates = [...Map.groupBy(groups, (g) => g.startMs)]
    .sort(([a], [b]) => a - b)
    .map(([startMs, rows]) => {
      const byHour = new Map<number, Windows>();
      for (const { offers, market } of rows) {
        for (const d of offers) {
          assert(d.startMs === startMs);
          const hour = Math.floor((d.at - startMs) / HOUR);
          const ranges = reprice(d, market);
          const all: Windows = byHour.get(hour) ?? { dual: [], buffered: [] };
          all.dual.push(...ranges.dual);
          all.buffered.push(...ranges.buffered);
          byHour.set(hour, all);
        }
      }
      const offers = Array.from(byHour, ([hour, w]) => ({
        startMs,
        hour,
        dual: union(w.dual),
        buffered: union(w.buffered),
      })).sort((a, b) => a.hour - b.hour);
      return { offers, summary: { startMs, ...summarize(rows, offers) } };
    });
  const hours = dates.flatMap((d) => d.offers);
  const first = hours.find((w) => nonmonotone(w.dual) || nonmonotone(w.buffered));
  const format = (ranges: Interval[]) => ranges.map(({ from, to }) => ({ fromXor: xor(from), toXor: xor(to) }));
  const example = first
    ? {
        startMs: first.startMs,
        hour: first.hour,
        dual: format(first.dual),
        buffered: format(first.buffered),
      }
    : null;
  return { total: summarize(groups, hours), dates: dates.map((d) => d.summary), example };
}
