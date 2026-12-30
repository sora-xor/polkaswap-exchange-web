/** Pre-sign estimates on completed hourly books. All quantities are base units.
 * The caller supplies the launch price and balances known at the quote. */
import assert from 'node:assert/strict';
import { expiryBook, passage } from './smart-expiry-model';
import { CAPITAL, HOUR, PRIOR } from './smart-validation-replay';

export const NETWORK = 100020612589707326n;
export const SELL_RATE = 600000000000000018n;
export type Bid = {
  capitalX: bigint;
  capitalT: bigint;
  cash: bigint;
  available: bigint;
  gross: bigint;
  held: bigint;
  timeLeftMs: number;
};

/** Test whether an executed whole sale leaves the session strictly ahead in
 * both currencies. No DAI is converted at the historical spot in the ledger. */
export function ahead(wealth: bigint, x: bigint, t: bigint, bid: Pick<Bid, 'capitalX' | 'capitalT'>) {
  assert(x > 0n && t > 0n && bid.capitalX > 0n && bid.capitalT > 0n);
  return wealth > CAPITAL && wealth * t * bid.capitalX > CAPITAL * bid.capitalT * x;
}

/** Remove the strongest contiguous 24 origins separately for the number
 * of joint wins and cash. Origins overlap, so this is a sensitivity test. */
export function support(paths: readonly { cash: bigint; win: boolean }[]) {
  assert(paths.length > 24);
  let cash = 0n,
    wins = 0,
    day = 0n,
    dayWins = 0,
    top = 0n,
    topWins = 0;
  for (const [i, p] of paths.entries()) {
    cash += p.cash;
    wins += Number(p.win);
    day += p.cash;
    dayWins += Number(p.win);
    if (i >= 24) {
      day -= paths[i - 24].cash;
      dayWins -= Number(paths[i - 24].win);
    }
    if (i >= 23) {
      if (day > top) top = day;
      topWins = Math.max(topWins, dayWins);
    }
  }
  const trimmed = cash - top;
  return {
    paths: paths.length,
    wins,
    cash: String(cash),
    trimmed: String(trimmed),
    withoutDay: wins - topWins,
    pass: trimmed > 0n && 2 * (wins - topWins) > paths.length - 24 && 2 * wins > paths.length,
  };
}

/** Stress the bid with each historical one-hour change in the same size's
 * post-haircut output. Keep the actual guaranteed lot on success. Test a
 * return to observed sale books and terminal spot levels, with one hour to
 * include each sale and charges on retries. Endpoints precede the quote. */
export function dualForecast(q: Bid, xs: readonly bigint[], ts: readonly bigint[]) {
  const { cash, available, gross, held, timeLeftMs } = q;
  assert(xs.length === PRIOR + 1 && ts.length === xs.length);
  assert(Number.isSafeInteger(timeLeftMs) && timeLeftMs >= 0 && timeLeftMs <= 335 * HOUR);
  assert(cash > gross + NETWORK && gross > 0n && held > 0n && available >= 2n * NETWORK);
  const horizon = Math.floor(timeLeftMs / HOUR);
  if (horizon < 5) return { enter: false, horizon, reason: 'expiry' } as const;
  const net = (gross * 994n) / 1000n;
  assert(net > 0n);
  const buy = xs.slice(0, PRIOR).map((x, i) => {
    assert(x > 0n && ts[i] > 0n);
    return (((net * ts[i]) / (x + net)) * 199n) / 200n;
  });
  const fills = buy.slice(0, PRIOR - horizon).map((v, i) => v > 0n && buy[i + 1] >= v);
  const position = {
    held,
    cost: gross + NETWORK,
    fee: NETWORK,
    available: available - NETWORK,
    sellRate: SELL_RATE,
    remainingMs: (horizon + 1) * HOUR,
  };
  const depth = (factor: 1n | 2n) => {
    const paths = passage(expiryBook(position, xs, ts, factor), position, true);
    assert.equal(paths.length, fills.length);
    let sold = 0,
      retries = 0;
    const outcomes = paths.map(({ wait }, i) => {
      if (!fills[i]) return { cash: -NETWORK, win: false };
      sold += Number(wait.sold);
      retries += wait.failures;
      const end = i + horizon;
      const win = wait.sold && wait.cash > 0n && ahead(cash + wait.cash, xs[end], ts[end], q);
      return { cash: wait.cash, win };
    });
    return { ...support(outcomes), sold, failedSales: retries };
  };
  const full = depth(1n),
    half = depth(2n);
  const enter = full.pass && half.pass;
  return {
    enter,
    horizon,
    reason: enter ? 'pass' : 'margin',
    filled: fills.filter(Boolean).length,
    full,
    half,
  } as const;
}
