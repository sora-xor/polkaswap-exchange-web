// @vitest-environment node
/** Independent checks on delayed execution. No future book is supplied to an entry decision. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { it, expect } from 'vitest';
import { slippageAudit, staleInterval } from '../../../../scripts/bots/smart-anchor-slippage';
import { quotedCredit } from '../../../../scripts/bots/smart-cadence-audit';
import { comparisonPanels, smartTenForwardObservation } from '../../../../scripts/bots/super-smart-compare';
import { units } from '../../../../scripts/bots/smart-validation-replay';

const unit = 10n ** 20n;
const dir = 'docs/reports/smart-anchor/';

it('bounds adverse moves conservatively even when gross amounts, fees and minimums round down', () => {
  const before = { x: 111n, t: 209n };
  for (const side of ['buy', 'sell'] as const) {
    let proved = 0;
    for (const x of [10n, 98n, 111n, 112n, 210n, 600n])
      for (const t of [40n, 145n, 208n, 209n, 212n, 350n])
        for (const rate of [0n, unit / 7n, unit / 3n]) {
          const after = { x, t };
          const valid = staleInterval(side, before, after, 17n, 103n, rate);
          if (!valid) continue;
          proved++;
          for (let q = 17n; q <= 103n; q++) {
            assert(quotedCredit(side, q, x, t, rate, 50n) < quotedCredit(side, q, before.x, before.t, rate, 50n));
          }
        }
    expect(proved).toBeGreaterThan(0);
    expect(staleInterval(side, before, before, 1n, 30n, 0n)).toBe(false);
    expect(() => staleInterval(side, before, before, 7n, 6n, 0n)).toThrow();
  }
});

/**
 * Independent polynomial certificate. Subtract the full rounding allowance from the
 * rational difference and clear denominators. Nonnegative Bernstein coefficients
 * on [lo,hi] imply the quadratic is nonnegative throughout, including between grid lots.
 */
it('reconstructs every reported failure and verifies its certificate across the entire interval', () => {
  const traces: Parameters<typeof slippageAudit>[0] = JSON.parse(readFileSync(dir + 'fills.json', 'utf8'));
  const result = slippageAudit(traces);
  expect(result).toEqual(JSON.parse(readFileSync(dir + 'slippage.json', 'utf8')));
  const fees = smartTenForwardObservation().fees;
  const panels = comparisonPanels('smart-ten-forward');
  for (const { scenario, failures, attempts } of result) {
    const rows = traces.filter((t) => t.arm === 'anchor' && t.scenario === scenario);
    expect(failures.length).toBe(rows.reduce((n, t) => n + t.failed.length, 0));
    expect(attempts).toBe(failures.length + rows.reduce((n, t) => n + t.fills.length, 0));
    for (const f of failures) {
      if (!f.allStale) continue;
      const panel = rows.find((t) => t.startMs === Date.parse(f.startUtc))!.panel;
      assert(panel === 'older' || panel === 'recent');
      const m = panels[panel];
      const i = m.timestamps.indexOf(Date.parse(f.quoteUtc));
      const buy = f.side === 'buy';
      const d = !buy && scenario === 'delayHalf' ? 2n : 1n;
      const [inputs, outputs] = buy ? [m.xorReserves, m.tokenReserves] : [m.tokenReserves, m.xorReserves];
      const u = inputs[i] / d,
        v = outputs[i] / d,
        a = inputs[i + 1] / d,
        b = outputs[i + 1] / d;
      const keep = unit - units(buy ? fees.swapFeePercent : fees.sellSwapFeePercent);
      const l = (BigInt(f.low) * (buy ? keep : unit)) / unit,
        h = (BigInt(f.high) * (buy ? keep : unit)) / unit;
      const k = (buy ? unit : keep) * 9950n,
        margin = 3n * 10000n * unit;
      const c2 = k * (v - b) - margin,
        c1 = k * (v * a - b * u) - margin * (a + u),
        c0 = -margin * a * u;
      const value = (z: bigint) => (c2 * z + c1) * z + c0;
      assert(value(l) >= 0n && value(h) >= 0n);
      assert(2n * value(l) + (h - l) * (2n * c2 * l + c1) >= 0n);
    }
  }
});
