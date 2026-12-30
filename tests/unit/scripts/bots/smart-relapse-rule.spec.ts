// @vitest-environment node
/** A wait is a single unsigned decision, never a reservation or automatic retry. */
import { expect, it } from 'vitest';
import { relapseSale } from '../../../../scripts/bots/smart-relapse-rule';
import { HOUR } from '../../../../scripts/bots/smart-window-model';
const q = {
  x: 100000n,
  t: 100000n,
  held: 1000n,
  sellRate: 0n,
  minimum: 985n,
  fee: 10n,
  available: 20n,
  basis: 974n,
  target: 985n,
  lagMs: HOUR,
};
const ts = Array<bigint>(503).fill(q.t);
const xs = ts.slice();
xs[51] = 90000n;
xs.fill(90000n, 53, 80);
const at = 1000 * HOUR;
const last = { at: at - HOUR, quotedAt: at - 2 * HOUR, minimum: 985n };

it('allows a single wait after a confirmed miss and keeps the forecast visible on later attempts', () => {
  for (const mode of ['relapseScreen', 'relapseRisk', 'relapse'] as const) {
    const r = relapseSale(mode, q, xs, ts, false, [last], at);
    expect(r).toMatchObject({
      misses: 1,
      mode,
      signal: true,
      wait: true,
      pairs: { indices: [52], repeat: 1 },
      weightBps: '9600',
    });
    expect(relapseSale(mode, q, xs, ts, true, [last], at)).toEqual({ ...r, previousWait: true, wait: false });
  }
});
it('preserves a high-margin exit under the fee test and makes no decision without a matching historical retry', () => {
  const rich = { ...q, basis: 800n };
  expect(relapseSale('relapse', rich, xs, ts, false, [last], at)).toMatchObject({ risk: true, wait: false });
  expect(relapseSale('relapseRisk', rich, xs, ts, false, [last], at).wait).toBe(true);
  expect(relapseSale('relapse', q, ts, ts, false, [last], at)).toMatchObject({ supported: false, wait: false });
  expect(() => relapseSale('relapse', q, xs, ts, false, [], at)).toThrow();
});
