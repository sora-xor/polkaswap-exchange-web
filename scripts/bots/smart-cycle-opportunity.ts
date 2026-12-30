/** Retrospective diagnostics only. The candidate and its private ledger do
 * not import this module. No historical outcome can authorize a purchase. */
import assert from 'node:assert/strict';
import { priceCohortOrder } from './smart-cohort-book';
import type { cohortPanels } from './smart-cohort-panels';
import type { CycleDecision } from './smart-cycle-study';
import { NETWORK, SELL_RATE, ahead } from './smart-dual-margin-model';
import { CAPITAL, HOUR, HOURS, PRIOR, xor } from './smart-validation-replay';

type Market = Pick<
  ReturnType<typeof cohortPanels>['grants'][number]['market'],
  'xorReserves' | 'tokenReserves' | 'timestamps'
>;

/** Isolate one additional unsigned first bid on an otherwise idle hourly book.
 * Use the actual historical quote and a fixed one-hour delay on both legs.
 * Try the first legal cash-positive whole sale. A miss spends a fee and
 * requires two fresh nondecreasing qualifying quotes to retry. */
export function isolatedCycle(d: CycleDecision, m: Market) {
  const i = PRIOR + Math.floor((d.at - d.startMs) / HOUR);
  const end = PRIOR + HOURS - 1;
  const horizon = Math.floor((m.timestamps[end] - d.at) / HOUR);
  assert(d.source === 'extra' && !d.signed && BigInt(d.cash) === CAPITAL);
  assert(m.timestamps[PRIOR] === d.startMs && i >= PRIOR && horizon >= 5 && i + horizon <= end);
  assert(m.xorReserves[i] === BigInt(d.x) && m.tokenReserves[i] === BigInt(d.t));
  const price = (j: number, input: bigint, side: 'buy' | 'sell') =>
    priceCohortOrder(
      { x: m.xorReserves[j], t: m.tokenReserves[j] },
      { kind: 'order', at: m.timestamps[j], input, side, fee: NETWORK, minimum: 1n, sold: 0n },
      { depth: 50, haircut: 50, sellRate: SELL_RATE }
    ).output;
  const gross = BigInt(d.gross),
    net = (gross * 994n) / 1000n;
  assert.equal(price(i, net, 'buy'), BigInt(d.held));
  const held = price(i + 1, net, 'buy');
  if (held < BigInt(d.held))
    return { cash: -NETWORK, failures: 1, reason: 'miss', dual: false, buffered: false, recovered: false } as const;
  let charges = NETWORK,
    failures = 0,
    previous = 0n;
  const launch = { capitalX: m.xorReserves[PRIOR], capitalT: m.tokenReserves[PRIOR] };
  for (let j = i + 2; j < i + horizon && charges + NETWORK <= BigInt(d.available); j++) {
    const out = price(j, held, 'sell');
    const legal = 19n * held <= m.tokenReserves[j] / 2n && out > gross + charges + NETWORK;
    const ready = legal && (!failures || (previous > 0n && out >= previous));
    previous = legal ? out : 0n;
    if (!ready) continue;
    const receipt = price(++j, held, 'sell');
    charges += NETWORK;
    if (receipt < out) {
      failures++;
      previous = 0n;
      continue;
    }
    const cash = receipt - gross - charges;
    const won = (time: number, cost = 0n) =>
      ahead(CAPITAL + cash - cost, m.xorReserves[time], m.tokenReserves[time], launch);
    const dual = won(end);
    return { cash, failures, reason: 'closed', dual, buffered: won(end, NETWORK), recovered: dual && !won(j) } as const;
  }
  return { cash: -gross - charges, failures, reason: 'open', dual: false, buffered: false, recovered: false } as const;
}

/** Count chances per group and distinct hours per date. Cash totals are
 * meaningful only for the first eligible quote in each idle group. */
export function idleOpportunities(groups: readonly { startMs: number; offers: CycleDecision[]; market: Market }[]) {
  const cache = new Map<string, ReturnType<typeof isolatedCycle>>();
  const dates = Map.groupBy(groups, (g) => g.startMs);
  return Array.from(dates, ([startMs, rows]) => {
    const hours = new Set<number>(),
      wins = new Set<number>(),
      buffered = new Set<number>(),
      passed = new Set<number>();
    let withOffer = 0,
      withDual = 0,
      withBuffer = 0,
      anyPass = 0,
      firstCash = 0n,
      firstDual = 0,
      firstOpen = 0,
      firstFailures = 0,
      firstXor = 0;
    for (const { offers, market } of rows) {
      if (!offers.length) continue;
      withOffer++;
      const results = offers.map((d, i) => {
        assert(d.startMs === startMs && (i === 0 || d.at > offers[i - 1].at));
        const hour = Math.floor((d.at - startMs) / HOUR);
        hours.add(hour);
        const key = [startMs, d.at, d.gross, d.held, d.x, d.t, d.available].join('/');
        if (!cache.has(key)) cache.set(key, isolatedCycle(d, market));
        const r = cache.get(key)!;
        if (r.dual) wins.add(hour);
        if (r.buffered) buffered.add(hour);
        if (d.forecast.add) passed.add(hour);
        return r;
      });
      firstCash += results[0].cash;
      firstOpen += Number(results[0].reason === 'open');
      firstFailures += results[0].failures;
      firstDual += Number(results[0].dual);
      firstXor += Number(results[0].cash > 0n);
      withDual += Number(results.some((r) => r.dual));
      withBuffer += Number(results.some((r) => r.buffered));
      anyPass += Number(offers.some((d) => d.forecast.add));
    }
    return {
      startMs,
      groups: rows.length,
      withOffer,
      withDual,
      withBuffer,
      anyPass,
      firstCashXor: xor(firstCash),
      firstXor,
      firstDual,
      firstOpen,
      firstFailures,
      hours: hours.size,
      dualHours: wins.size,
      bufferedHours: buffered.size,
      passHours: passed.size,
    };
  }).sort((a, b) => a.startMs - b.startMs);
}
