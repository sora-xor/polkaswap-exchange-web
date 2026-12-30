/** Size only the discretionary part of a previously reviewed XOR opening. All amounts are codec integers. */
import assert from 'node:assert/strict';
import type { RecoveryTerms } from './smart-recovery-model';
import type { SizingMode } from './smart-sizing-validation';
import type { unwindForecast } from './smart-unwind-model';

const HOUR = 3600000;
const RATE = 10n ** 20n;
const BPS = 10000n;
type Forecast = ReturnType<typeof unwindForecast>;

/** Worst fraction of the legal 5% exit lot used by a favourable delayed purchase.
 * Transport each completed pair of one-hour reserve changes onto the current pool.
 * Allow for excess DAI at receipt and half-depth sales at receipt and one hour later.
 */
export function liquidityLoad(q: bigint, terms: RecoveryTerms, xs: readonly bigint[], ts: readonly bigint[]) {
  const {
    x,
    t,
    costs: { buyRate },
  } = terms;
  assert(q > 0n && q <= terms.ceiling && x > 0n && t > 1n && buyRate >= 0n && buyRate < RATE);
  assert(xs.length === 503 && ts.length === 503);
  const net = (q * (RATE - buyRate)) / RATE;
  assert(net > 0n);
  let maximum = 0n;
  // Exclude the current close. Its book may only be used as the known quote, never a historical receipt.
  for (let i = 0; i + 2 < 502; i++) {
    assert(xs[i] > 0n && xs[i + 1] > 0n && ts[i] > 0n && ts[i + 1] > 0n && ts[i + 2] > 0n);
    const x1 = (x * xs[i + 1]) / xs[i],
      t1 = (t * ts[i + 1]) / ts[i],
      t2 = (t * ts[i + 2]) / ts[i];
    const reserve = (t1 < t2 ? t1 : t2) / 2n;
    if (!x1 || !reserve) return BPS;
    const held = (net * t1) / (x1 + net);
    const load = (19n * held * BPS + reserve - 1n) / reserve;
    if (load >= BPS) return BPS;
    if (load > maximum) maximum = load;
  }
  return maximum;
}

/** Retain a fraction of the room above the fee floor. Round down to the approved grid.
 * Compute a single amount from the original forecast. Never search sizes for a lucky score.
 */
export function sizingTarget(
  mode: SizingMode,
  q: bigint,
  low: bigint,
  base: bigint,
  steps: bigint,
  lag: number,
  load: bigint,
  forecast: Forecast
) {
  assert(['depthCap', 'reliable', 'sized'].includes(mode));
  assert(low > 0n && q >= low && base > 0n && steps > 0n && steps % 2n === 0n && load >= 0n && load <= BPS);
  assert(Number.isSafeInteger(lag) && lag >= 0 && lag <= HOUR);
  const rates = [forecast.full, forecast.half].map(({ ordinary: { paths, sold } }) => {
    assert(Number.isSafeInteger(paths) && Number.isSafeInteger(sold) && paths > 0 && sold >= 0 && sold <= paths);
    return (BigInt(sold) * BPS) / BigInt(paths);
  });
  const reliability = rates[0] < rates[1] ? rates[0] : rates[1];
  const available = (mode === 'depthCap' ? BPS : reliability) * (mode === 'reliable' ? BPS : BPS - load);
  const mass = BPS * BPS * BigInt(HOUR);
  const withheld = (q - low) * (BPS * BPS - available) * BigInt(lag);
  const target = q - (withheld + mass - 1n) / mass;
  const minIndex = (low * steps + base - 1n) / base;
  const bottom = minIndex > steps / 2n ? minIndex : steps / 2n;
  const index = ((target + 1n) * steps - 1n) / base;
  const rounded = (base * (index < bottom ? bottom : index > steps ? steps : index)) / steps;
  const proposed = withheld && bottom <= steps && rounded < q ? rounded : q;
  assert(proposed >= low && proposed <= q);
  return {
    loadBps: Number(load),
    reliabilityBps: Number(reliability),
    target: String(target),
    proposed: String(proposed),
  };
}

/** Do not destroy a prior sale or add stale fees just to reduce a debit.
 * Match both depths and both first-sale stresses on the identical historical horizons.
 */
export function protectsExits(prior: Forecast, reduced: Forecast) {
  let better = false;
  for (const depth of ['full', 'half'] as const) {
    const a = prior[depth],
      b = reduced[depth];
    if ((a.recent && !b.recent) || (a.recentRetry && !b.recentRetry)) return false;
    for (const name of ['ordinary', 'retry'] as const) {
      const x = a[name],
        y = b[name];
      assert(x.paths === y.paths);
      if (y.sold < x.sold || y.failures > x.failures || BigInt(y.trimmed) < BigInt(x.trimmed)) return false;
      if (y.sold > x.sold || y.failures < x.failures || (y.sold > 0 && BigInt(y.trimmed) > BigInt(x.trimmed)))
        better = true;
    }
  }
  return better;
}
