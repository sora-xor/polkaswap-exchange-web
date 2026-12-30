/** Offline XOR inventory risk. All proceeds, deficits and fees are in integer base units. */
import assert from 'node:assert/strict';
import { expiryBook, type Liquidation } from './smart-expiry-model';
import type { ExitQuote } from './smart-opportunity-rule';
import { HOUR, type Track } from './smart-passage-model';
import type { bidAccess } from './smart-window-model';

type Window = {
  principal: bigint;
  basis: bigint;
  fee: bigint;
  available: bigint;
  remainingMs: number;
  ageMs: number;
};

/** Settle a whole lot through the exclusive grant cutoff. The last six hours permit a
 * quarter-principal discount, except on young positions until the final two hours.
 * Never allow a failed sale to spend another fee before the receipt arrives.
 */
export function terminalLot(q: Window, offer: Track['offer'], start: number, lag: 0 | 1) {
  const { principal, basis, fee, available, remainingMs, ageMs } = q;
  assert(principal > 0n && basis >= principal && fee > 0n && available >= 0n);
  assert(Number.isSafeInteger(remainingMs) && remainingMs > 0 && remainingMs <= 336 * HOUR);
  assert(Number.isSafeInteger(ageMs) && Number.isSafeInteger(start) && start >= 0 && start * HOUR + ageMs >= 0);
  let paid = 0n,
    failures = 0,
    legal = false;
  for (let h = start; (h + lag) * HOUR < remainingMs; h++) {
    if (paid + fee > available) break;
    const quote = offer(h);
    if (!quote.legal) continue;
    legal = true;
    const left = remainingMs - h * HOUR;
    const settle = left <= 6 * HOUR && (left <= 2 * HOUR || ageMs + h * HOUR >= 36 * HOUR);
    const threshold = basis + paid + fee;
    if (settle ? quote.credit < threshold - principal / 4n : quote.credit <= threshold) continue;
    h += lag;
    paid += fee;
    const credit = lag ? offer(h).credit : quote.credit;
    if (credit >= quote.credit) {
      const cash = credit - basis - paid;
      return { reason: cash > 0n ? 'profit' : 'settled', cash, failures, timeMs: h * HOUR, open: false } as const;
    }
    failures++;
  }
  const reason = paid + fee > available ? 'budget' : failures ? 'stale' : legal ? 'price' : 'blocked';
  return { reason, cash: -basis - paid, failures, timeMs: remainingMs, open: true } as const;
}
type Outcome = ReturnType<typeof terminalLot>;
type Sample = { weight: bigint; outcome: Outcome };

/** Estimate the cash at risk from unclosed positions separately from losses on actual sales. */
export function terminalRisk(rows: readonly Sample[]) {
  let mass = 0n,
    cash = 0n,
    debit = 0n,
    gains = 0n,
    failures = 0n,
    time = 0n;
  const counts = { profit: 0n, settled: 0n, price: 0n, blocked: 0n, stale: 0n, budget: 0n };
  for (const { weight, outcome: r } of rows) {
    assert(weight > 0n);
    mass += weight;
    cash += r.cash * weight;
    counts[r.reason] += weight;
    if (r.open) debit -= weight * r.cash;
    if (r.cash > 0n) gains += weight * r.cash;
    failures += BigInt(r.failures) * weight;
    time += BigInt(r.timeMs) * weight;
  }
  assert(mass > 0n);
  const open = mass - counts.profit - counts.settled;
  const bps = (x: bigint) => Number((10000n * x) / mass);
  return {
    mass,
    open,
    cash,
    debit,
    gains,
    failures,
    stats: {
      openBps: bps(open),
      profitBps: bps(counts.profit),
      settledBps: bps(counts.settled),
      priceBps: bps(counts.price),
      blockedBps: bps(counts.blocked),
      staleBps: bps(counts.stale),
      budgetBps: bps(counts.budget),
      cash: String(cash / mass),
      debit: String(debit / mass),
      meanMs: Number(time / mass),
      failuresPer10000: bps(failures),
    },
  };
}

/** Use one full remaining horizon per day. The first hour is reserved for a delayed
 * bid. Access estimates price missed purchases separately from conditional sale risk.
 */
export function horizonDepth(
  book: ReturnType<typeof expiryBook>,
  position: Liquidation,
  access: Pick<ReturnType<typeof bidAccess>, 'fill' | 'missed'>,
  buyFee: bigint
) {
  const { cost, fee, remainingMs, available } = position;
  const hours = Math.ceil(remainingMs / HOUR);
  assert(book.length === 502 && hours >= 24 && hours <= 336 && buyFee > 0n && cost > buyFee);
  assert(access.fill >= 0n && access.missed >= 0n && access.fill + access.missed > 0n);
  const rows: Sample[] = [];
  let best = 0n,
    worst = 0n;
  for (let end = book.length; end >= hours; end -= 24) {
    const result = terminalLot(
      { principal: cost - buyFee, basis: cost, fee, available, remainingMs, ageMs: -HOUR },
      (h) => {
        const tick = book[end - hours + h];
        return { credit: tick.out, legal: tick.legal };
      },
      2,
      1
    );
    rows.push({ outcome: result, weight: 1n });
    if (result.cash > best) best = result.cash;
    if (result.cash < worst) worst = result.cash;
  }
  const { stats, mass, debit, gains, cash, open } = terminalRisk(rows);
  const net = (n: bigint) => access.fill * n - access.missed * mass * buyFee;
  const total = mass * (access.fill + access.missed);
  return {
    ...stats,
    paths: rows.length,
    expected: String(net(cash) / total),
    trimmed: String(net(cash - best) / total),
    strong: net(cash - best) > 0n && debit <= mass * fee,
    weak: open >= 2n && debit > gains && cash - worst < 0n,
  };
}

/** On paired relative reserve paths compare accepting this profitable quote with waiting
 * for the next one. The same clock and allowance are used in both branches of each pair.
 */
export function horizonComparison(
  q: ExitQuote,
  tracks: readonly Track[],
  window: Pick<Window, 'principal' | 'ageMs' | 'remainingMs'>
) {
  assert(q.minimum > q.basis + q.fee && q.minimum < q.target && q.available >= 2n * q.fee);
  assert(Number.isSafeInteger(q.lagMs) && q.lagMs > 0 && q.lagMs <= HOUR && window.remainingMs > 6 * HOUR);
  const now: Sample[] = [],
    later: Sample[] = [];
  let best = 0n,
    stale = 0n;
  for (const { offer } of tracks) {
    assert(offer(0).legal && offer(0).credit === q.minimum);
    let gain = 0n;
    for (const lag of [0, 1] as const) {
      const weight = BigInt(lag ? q.lagMs : HOUR - q.lagMs);
      if (!weight) continue;
      const terms = { ...q, ...window };
      const a = terminalLot(terms, offer, 0, lag),
        b = terminalLot(terms, offer, 1, lag);
      if (a.failures) stale += weight;
      gain += weight * (a.cash - b.cash);
      now.push({ weight, outcome: a });
      later.push({ weight, outcome: b });
    }
    if (gain > best) best = gain;
  }
  if (!tracks.length) return { paths: 0, now: null, later: null, staleBps: null, prefer: false };
  const a = terminalRisk(now),
    b = terminalRisk(later);
  return {
    paths: tracks.length,
    now: a.stats,
    later: b.stats,
    staleBps: Number((10000n * stale) / a.mass),
    prefer:
      a.open < b.open && a.debit < b.debit && a.cash - b.cash > best && 2n * stale < a.mass && a.failures <= b.failures,
  };
}
