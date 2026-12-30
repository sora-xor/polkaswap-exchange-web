/** Score a single liquidity book after replay. Supply one spot pair per start
 * across all schedules. Neither endpoint is passed back to the strategy. */
import assert from 'node:assert/strict';
import type { WalletRow } from './smart-cohort-metrics';
import { CAPITAL, units, xor } from './smart-validation-replay';
import { earnings } from './smart-wallet-earnings-metrics';
import type { earningsTrial } from './smart-wallet-earnings-study';

export type Spot = ReturnType<typeof earningsTrial>['spots'][number];
const FEE = 100020612589707326n;

/** Convert the start and end prices to a common denominator. The hurdle is
 * the extra XOR needed to keep starting DAI value, rounded up one base unit
 * where necessary. Win classification always uses the unrounded prices. */
function prices({ initial, end }: Spot) {
  const reserve = (s: string) => {
    assert(typeof s === 'string' && /^[1-9]\d{0,38}$/.test(s), 'Invalid reserve');
    return BigInt(s);
  };
  const a = reserve(initial.t) * reserve(end.x),
    b = reserve(end.t) * reserve(initial.x);
  return {
    daiGain: (net: bigint) => (CAPITAL + net) * b > CAPITAL * a,
    hurdle: a > b ? (CAPITAL * (a - b) + b - 1n) / b : 0n,
  };
}

/** Compare net spendable XOR and its expiry spot value with starting wealth.
 * A paid miss counts as activity. Only resolved active wallets enter the four
 * mutually exclusive outcomes or the margin distribution. The extra fee is
 * a sensitivity on unchanged receipts. Each deletion removes a whole start. */
export function dualOutcomes(rows: readonly WalletRow[], spots: readonly Spot[]) {
  const { scheduled, approved, active, idle, resolved } = earnings(rows);
  const rates = new Map(spots.map((s) => [s.startMs, prices(s)]));
  assert.equal(rates.size, spots.length, 'Duplicate spot');
  const margins: bigint[] = [];
  let idleDaiGain = 0,
    unresolvedMarkedDual = 0,
    xorOnly = 0,
    daiOnly = 0,
    afterFeeXorOnly = 0,
    afterFeeDaiOnly = 0;
  const dates = Array.from(
    Map.groupBy(rows, (r) => r.startMs),
    ([startMs, group]) => {
      const day = { startMs, approved: 0, resolved: 0, dual: 0, afterFee: 0, margin: 0n };
      for (const r of group) {
        if (!r.accepted) continue;
        day.approved++;
        const rate = rates.get(startMs);
        assert(rate, 'Missing spot');
        const cash = units(r.cashXor),
          marked = units(r.markedXor);
        assert(cash >= -CAPITAL && marked >= -CAPITAL, 'Negative balance');
        if (r.open || r.pending) {
          if (marked > 0n && rate.daiGain(marked)) unresolvedMarkedDual++;
          continue;
        }
        assert.equal(cash, marked, 'Unexpected inventory value');
        if (!r.fills && !r.failures) {
          if (rate.daiGain(0n)) idleDaiGain++;
          continue;
        }
        day.resolved++;
        const margin = cash - rate.hurdle;
        margins.push(margin);
        day.margin += margin;
        if (cash > 0n && rate.daiGain(cash)) day.dual++;
        else if (cash > 0n) xorOnly++;
        else if (rate.daiGain(cash)) daiOnly++;
        if (cash > FEE && rate.daiGain(cash - FEE)) day.afterFee++;
        else if (cash > FEE) afterFeeXorOnly++;
        else if (rate.daiGain(cash - FEE)) afterFeeDaiOnly++;
      }
      return day;
    }
  ).sort((a, b) => a.startMs - b.startMs);
  assert.equal(margins.length, resolved);
  margins.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  const total = margins.reduce((a, b) => a + b, 0n);
  const dual = dates.reduce((n, d) => n + d.dual, 0),
    afterFee = dates.reduce((n, d) => n + d.afterFee, 0);
  return {
    scheduled,
    approved,
    active,
    idle,
    idleDaiGain,
    unresolved: active - resolved,
    unresolvedMarkedDual,
    resolved,
    dual,
    xorOnly,
    daiOnly,
    neither: resolved - dual - xorOnly - daiOnly,
    afterFee,
    afterFeeXorOnly,
    afterFeeDaiOnly,
    afterFeeNeither: resolved - afterFee - afterFeeXorOnly - afterFeeDaiOnly,
    totalMarginXor: xor(total),
    medianMarginXor: resolved
      ? xor((margins[Math.floor((resolved - 1) / 2)] + margins[Math.floor(resolved / 2)]) / 2n)
      : null,
    worstMarginXor: resolved ? xor(margins[0]) : null,
    byDate: dates.map(({ margin, ...day }) => ({ ...day, totalMarginXor: xor(margin) })),
    dualDates: dates.filter((d) => d.dual).length,
    afterFeeDates: dates.filter((d) => d.afterFee).length,
    worstWithoutOne: dates.length > 1 ? dual - Math.max(...dates.map((d) => d.dual)) : null,
    worstAfterFeeWithoutOne: dates.length > 1 ? afterFee - Math.max(...dates.map((d) => d.afterFee)) : null,
    worstMarginWithoutOneXor:
      dates.length > 1 ? xor(total - dates.reduce((a, b) => (a.margin > b.margin ? a : b)).margin) : null,
  };
}
