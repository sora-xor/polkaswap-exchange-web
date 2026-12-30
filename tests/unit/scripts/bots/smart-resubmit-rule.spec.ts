// @vitest-environment node
/** Paired synthetic reserve histories with an already paid fee on a final balance. */
import { expect, it } from 'vitest';
import { HOUR } from '../../../../scripts/bots/smart-passage-model';
import type { ResubmitTerms } from '../../../../scripts/bots/smart-resubmit-model';
import { compareResubmissions, resubmitSale } from '../../../../scripts/bots/smart-resubmit-rule';
import type { ResubmitMode } from '../../../../scripts/bots/smart-resubmit-validation';

const q: ResubmitTerms = {
  x: 26000n,
  t: 16000n,
  at: 600 * HOUR,
  ageMs: 8 * HOUR,
  remainingMs: 220 * HOUR,
  lagMs: HOUR,
  held: 450n,
  original: 1000n,
  first: 550n,
  basis: 1100n,
  buyFee: 100n,
  maximum: 10000n,
  proceeds: 680n,
  failed: 100n,
  fee: 100n,
  available: 500n,
  sellRate: 0n,
  minimum: 661n,
  target: 620n,
  miss: { quotedAt: 598 * HOUR, at: 599 * HOUR, minimum: 661n },
};
/** When the first quote fails, the next one fills before the original can retry. */
function episode(index: number, move = true) {
  return {
    index,
    path: {
      book: (h: number) => ({ x: move ? ([q.x, 25000n, 27500n][h] ?? 30000n) : q.x, t: q.t }),
      closes: () => Array<bigint>(168).fill(10000n),
    },
  };
}
it('requires improvement after dropping the best historical recovery', () => {
  const a = episode(90),
    b = episode(120);
  const f = compareResubmissions(q, [a, b]);
  expect(f.now).toMatchObject({ firstFillBps: 0, profitBps: 10000, cash: '43', capped: '-59', failedFees: '100' });
  expect(f.later).toMatchObject({
    nextHourBps: 10000,
    firstFillBps: 10000,
    profitBps: 10000,
    cash: '79',
    capped: '41',
    failedFees: '0',
  });
  expect(f).toMatchObject({ robust: true, trimmedGain: '100' });
  expect(compareResubmissions(q, [a])).toMatchObject({ robust: false, trimmedGain: null });
  expect(compareResubmissions(q, [a, episode(120, false)])).toMatchObject({ robust: false, trimmedGain: '0' });
});
it('mixes prompt and delayed receipts without losing a path or rounding the decision', () => {
  const f = compareResubmissions({ ...q, lagMs: HOUR / 2 }, [episode(90), episode(120)]);
  expect(f.now).toMatchObject({ firstFillBps: 5000, failedFees: '50', cash: '42' });
  expect(f.later).toMatchObject({ firstFillBps: 10000, failedFees: '0', cash: '47' });
  expect(f).toMatchObject({ robust: true, trimmedGain: '37' });
  expect(compareResubmissions({ ...q, lagMs: 1 }, [episode(90), episode(120)]).robust).toBe(false);
});
it('rejects shared or incomplete origins and unknown delays', () => {
  for (const index of [19, 100, 274]) expect(() => compareResubmissions(q, [episode(90), episode(index)])).toThrow();
  for (const lagMs of [0, HOUR + 1, NaN]) expect(() => compareResubmissions({ ...q, lagMs }, [])).toThrow();
});
it('leaves unsupported retries alone except in the mandatory wait comparator', () => {
  const xs = Array<bigint>(503).fill(q.x),
    ts = Array<bigint>(503).fill(q.t);
  for (const mode of ['resubmit', 'resubmitScreen', 'resubmitWait'] as const) {
    const e = resubmitSale(mode, q, xs, ts);
    expect(e).toMatchObject({
      mode,
      credit: '661',
      target: '620',
      failed: '100',
      held: '450',
      wait: mode === 'resubmitWait',
      robust: false,
      forecast: { indices: [], now: null, later: null },
    });
    expect(() => JSON.stringify(e)).not.toThrow();
  }
  expect(() => resubmitSale('balance' as ResubmitMode, q, xs, ts)).toThrow();
});
it('defers selectively on repeatable advantage with the original signed terms', () => {
  const xs = Array<bigint>(503).fill(q.x),
    ts = Array<bigint>(503).fill(q.t);
  for (const i of [50, 100, 150, 200, 250]) {
    xs[i - 1] = 24000n;
    xs[i + 1] = 25000n;
    xs[i + 2] = 27500n;
    xs[i + 3] = 30000n;
    xs[i + 4] = 30000n;
  }
  xs[501] = 24000n;
  const e = resubmitSale('resubmit', q, xs, ts);
  expect(e.forecast.indices).toHaveLength(5);
  expect(e).toMatchObject({ wait: true, robust: true, target: '620', credit: '661' });
});
