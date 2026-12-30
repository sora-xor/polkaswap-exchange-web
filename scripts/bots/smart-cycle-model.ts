/** Full-cycle pre-sign research. Inputs are a known bid and hourly prefix.
 * The last element is the quote hour and is excluded from every scenario. */
import assert from 'node:assert/strict';
import { ahead, NETWORK, SELL_RATE, type Bid } from './smart-dual-margin-model';
import { expiryBook, passage, type Branch } from './smart-expiry-model';
import { CAPITAL, HOUR, PRIOR } from './smart-validation-replay';

type Path = { origin: number; filled: boolean; sale: Branch };
type Source = 'extra' | 'incumbent' | 'ordinary';

/** Return the spendable surplus above the more demanding of the two marks.
 * Round upward on the required wealth. Win counts use strict cross-products. */
export function surplus(q: Bid, gain: bigint, x: bigint, t: bigint) {
  assert(x > 0n && t > 0n && q.capitalX > 0n && q.capitalT > 0n);
  const den = q.capitalX * t;
  const required = (CAPITAL * q.capitalT * x + den - 1n) / den;
  const margin = q.cash + gain - (required > CAPITAL ? required : CAPITAL);
  return margin > gain ? gain : margin;
}

/** Score the linked buy, sale and terminal observations only after deciding
 * the sale. A positive mark before the end cannot rescue a losing terminal mark. */
export function cycleEvidence(q: Bid, xs: readonly bigint[], ts: readonly bigint[], paths: readonly Path[]) {
  const horizon = Math.floor(q.timeLeftMs / HOUR);
  let cash = 0n,
    score = 0n,
    best = 0n,
    worst = 0n,
    dayCash = 0n,
    dayScore = 0n,
    peak = 0n;
  let misses = 0,
    open = 0,
    retries = 0,
    atSale = 0,
    direct = 0,
    recovered = 0,
    confirmed = 0,
    buffered = 0;
  const sales = new Map<number, bigint>();
  const days: { origin: number; cash: bigint; credit: bigint }[] = [];
  let first = 0;
  for (const { origin, filled, sale } of paths) {
    const end = origin + horizon;
    assert(origin >= 0 && origin > (days.at(-1)?.origin ?? -1) && end < PRIOR && end < xs.length && end < ts.length);
    const gain = filled ? sale.cash : -NETWORK;
    let credit = 0n;
    if (!filled) misses++;
    else {
      retries += sale.failures;
      if (!sale.sold) open++;
      else {
        const exit = origin + sale.hours;
        assert(gain > 0n && exit <= end && exit >= origin + 3);
        const win = (i: number, fee = 0n) => ahead(q.cash + gain - fee, xs[i], ts[i], q);
        const immediate = win(exit);
        atSale += Number(immediate);
        if (win(end)) {
          if (immediate) direct++;
          else recovered++;
          buffered += Number(win(end, NETWORK));
          const prior = Math.max(exit, end - 1);
          if (win(prior)) {
            confirmed++;
            const a = surplus(q, gain, xs[prior], ts[prior]),
              b = surplus(q, gain, xs[end], ts[end]);
            credit = a < b ? a : b;
            const total = (sales.get(exit) ?? 0n) + credit;
            if (total > peak) peak = total;
            sales.set(exit, total);
          }
        }
      }
    }
    if (gain < 0n) credit = gain;
    cash += gain;
    score += credit;
    days.push({ origin, cash: gain, credit });
  }
  // Visit both edges of every possible calendar day even inside gaps. An
  // extreme can occur as a loss drops out without a new matching origin.
  let last = 0;
  for (let hour = 0; hour < PRIOR + 24 && first < days.length; hour++) {
    if (days[last]?.origin === hour) {
      dayCash += days[last].cash;
      dayScore += days[last++].credit;
    }
    if (days[first].origin === hour - 24) {
      dayCash -= days[first].cash;
      dayScore -= days[first++].credit;
    }
    if (dayCash < worst) worst = dayCash;
    if (dayScore > best) best = dayScore;
  }
  return {
    paths: paths.length,
    misses,
    open,
    retries,
    atSale,
    direct,
    recovered,
    confirmed,
    buffered,
    cash: String(cash),
    score: String(score),
    withoutDay: String(score - best),
    withoutSale: String(score - peak),
    withoutWorstDay: String(cash - worst),
    add: confirmed > misses + open && score > best && score > peak,
    avoid: misses > buffered && cash < worst,
  };
}

/** Retain only distinct runs of historical quotes covering today's guaranteed
 * inventory at no more than a one-fee premium. The inclusion test uses that
 * origin's own minimum. The delayed exit holds only the proposed minimum. */
export function cycleForecast(q: Bid, xs: readonly bigint[], ts: readonly bigint[]) {
  const { gross, held, available, cash, timeLeftMs } = q;
  assert(xs.length === PRIOR + 1 && ts.length === xs.length);
  assert(Number.isSafeInteger(timeLeftMs) && timeLeftMs >= 0 && timeLeftMs <= 335 * HOUR);
  assert(
    gross > 0n && held > 0n && cash > gross + NETWORK && available >= 2n * NETWORK && q.capitalX > 0n && q.capitalT > 0n
  );
  const horizon = Math.floor(timeLeftMs / HOUR);
  if (horizon < 5) return { horizon, add: false, avoid: false, reason: 'expiry' } as const;
  const net = (gross * 994n) / 1000n;
  assert(net > 0n);
  const buys = xs.slice(0, PRIOR).map((x, i) => {
    assert(x > 0n && ts[i] > 0n);
    return (((net * ts[i]) / (x + net)) * 199n) / 200n;
  });
  const origins: { origin: number; filled: boolean }[] = [];
  for (let i = 0; i < PRIOR - horizon; i++) {
    if (i && xs[i - 1] === xs[i] && ts[i - 1] === ts[i]) continue;
    const premium = buys[i] - held;
    if (premium < 0n || premium * gross > held * NETWORK) continue;
    origins.push({ origin: i, filled: buys[i + 1] >= buys[i] });
  }
  const position = {
    held,
    cost: gross + NETWORK,
    fee: NETWORK,
    available: available - NETWORK,
    sellRate: SELL_RATE,
    remainingMs: (horizon + 1) * HOUR,
  };
  const depth = (factor: 1n | 2n) => {
    if (!origins.length) return cycleEvidence(q, xs, ts, []);
    const paths = passage(expiryBook(position, xs, ts, factor), position, true);
    return cycleEvidence(
      q,
      xs,
      ts,
      origins.map((o) => ({ ...o, sale: paths[o.origin].wait }))
    );
  };
  const full = depth(1n),
    half = depth(2n),
    falling = held < buys[PRIOR - 1];
  const add = full.add && half.add;
  const avoid = falling && full.avoid && half.avoid;
  assert(!(add && avoid));
  return {
    horizon,
    full,
    half,
    falling,
    add,
    avoid,
    reason: !origins.length ? 'unmatched' : add ? 'cycle' : avoid ? 'risk' : 'keep',
  } as const;
}

/** With interventions disabled a new bid stays unsigned and all existing bids pass. */
export function cycleAction(
  arm: 'screen' | 'shadow',
  source: Source,
  forecast: Pick<ReturnType<typeof cycleForecast>, 'add' | 'avoid'>
) {
  assert(arm === 'screen' || arm === 'shadow');
  if (source === 'extra') return arm === 'screen' && forecast.add;
  return arm === 'shadow' || !forecast.avoid;
}
