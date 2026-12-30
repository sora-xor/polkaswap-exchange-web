// @vitest-environment node
/** Synthetic watches and outcomes only. The replay loader is never needed. */
import { expect, it, vi } from 'vitest';
import { advanceRegime, regimeOdds, watchRegime, type Label } from '../../../../scripts/bots/smart-regime-odds-model';

vi.mock('../../../../scripts/bots/smart-validation-replay', () => ({ HOUR: 3_600_000, HOURS: 336 }));

const day = 86_400_000;
const start = 1000 * day;
const decision = start + 27 * day;

/** A daily start with no replacement unless the test supplies its outcome. */
function label(index: number, changes: Partial<Label> = {}): Label {
  return {
    startMs: start + index * day,
    panel: 'older',
    phase: index % 14,
    wallet: 0,
    regime: 'rising',
    signed: false,
    filled: false,
    positive: false,
    ...changes,
  };
}

it('uses the executable XOR per DAI ratio and requires more than 50 whole basis points in either direction', () => {
  const scale = 10n ** 26n;
  const xs = Array<bigint>(503).fill(scale);
  const ts = [...xs];
  xs[502] = 2n * scale;
  const high = 20051n * scale;
  const low = 19949n * scale;
  expect(watchRegime(xs, ts, high, low)).toEqual({ regime: 'rising', moveBps: 51, priorSumSquares: 0 });
  expect(watchRegime(xs, ts, low, high)).toEqual({ regime: 'falling', moveBps: -51, priorSumSquares: 0 });
  expect(watchRegime(xs, ts, high - 1n, low)).toMatchObject({ regime: 'range', moveBps: 50 });
  expect(watchRegime(xs, ts, low, high - 1n)).toMatchObject({ regime: 'range', moveBps: -50 });
  expect(watchRegime(xs, ts, 2n, 2n).regime).toBe('range');
});

it('compares against seven completed daily moves and excludes the current quote from volatility', () => {
  const xs = Array<bigint>(503).fill(1n);
  const ts = [...xs];
  for (const d of [2, 4, 6, 8]) {
    xs[502 - d * 24] = 201n;
    ts[502 - d * 24] = 199n;
  }
  expect(watchRegime(xs, ts, 201n, 199n)).toEqual({ regime: 'range', moveBps: 100, priorSumSquares: 70_000 });
  expect(watchRegime(xs, ts, 20101n, 19899n).regime).toBe('rising');
  expect(watchRegime(xs, ts, 19899n, 20101n).regime).toBe('falling');
  expect(() => watchRegime([...xs, 1n], [...ts, 1n], 1n, 1n)).toThrow();
  expect(() => watchRegime(xs, ts, 0n, 1n)).toThrow();
  ts[502 - 8 * 24] = 0n;
  expect(() => watchRegime(xs, ts, 1n, 1n)).toThrow();
});

it('admits the exact full-grant cutoff and ignores other panels, unfinished starts and future labels', () => {
  const win = { signed: true, filled: true, positive: true };
  const complete = label(13, win);
  const unseen = [
    label(0, { panel: 'recent' }),
    label(13, { startMs: complete.startMs + 1 }),
    label(26),
    label(27),
    label(28),
  ];
  const prior = { signed: 0.5, filled: 0.5, positive: 0.5 };
  expect(regimeOdds([complete, ...unseen], 'older', decision - 1, 'rising')).toEqual({
    days: 0,
    matches: 0,
    latestEnd: null,
    history: prior,
    pooled: prior,
    model: prior,
    scarce: false,
    pooledScarce: false,
  });
  const odds = regimeOdds([complete], 'older', decision, 'rising');
  expect(odds).toMatchObject({
    days: 1,
    matches: 1,
    latestEnd: decision,
    history: prior,
    pooled: { positive: 15 / 29 },
  });
  expect(regimeOdds([complete, ...unseen], 'older', decision, 'rising')).toEqual(odds);
  expect(regimeOdds([...unseen.map((r) => ({ ...r, ...win })), complete], 'older', decision, 'rising')).toEqual(odds);
});

it('shares one daily vote across wallets, with only phase zero contributing to disjoint history', () => {
  const rows = [
    label(0, { signed: true, filled: true, positive: true }),
    label(0, { wallet: 1, signed: true }),
    label(0, { wallet: 2, regime: 'range' }),
    label(1, { signed: true, filled: true, regime: 'range' }),
  ];
  const odds = regimeOdds(rows, 'older', decision, 'rising');
  // Two thirds of the first day match. The prior contributes 28 daily votes.
  expect(odds).toMatchObject({
    days: 2,
    matches: 1,
    history: { signed: 5 / 9, filled: 4 / 9, positive: 4 / 9 },
    pooled: { signed: 47 / 90, filled: 46 / 90, positive: 43 / 90 },
    model: { signed: 1376 / 2580, filled: 1318 / 2580, positive: 1234 / 2580 },
  });
  const replicated = rows.slice(0, 3).flatMap((r) => [0, 3, 6].map((n) => ({ ...r, wallet: n + r.wallet })));
  expect(regimeOdds([rows[3], ...replicated], 'older', decision, 'rising')).toEqual(odds);
  const absent = regimeOdds(rows, 'older', decision, 'falling');
  expect(absent).toMatchObject({ matches: 0, scarce: false, model: odds.pooled });
});

/** Construct fourteen elapsed dates with independent matched and pooled signing counts. */
function dates(matches: number, matchedSigns: number, otherSigns: number) {
  return Array.from({ length: 14 }, (_, i) =>
    label(i, {
      regime: i < matches ? 'rising' : 'range',
      signed: i < matches ? i < matchedSigns : i < matches + otherSigns,
    })
  );
}

it('requires a strictly lower signing rate than both half and the pooled estimate', () => {
  const tiePool = regimeOdds(dates(7, 3, 1), 'older', decision, 'rising');
  expect(tiePool).toMatchObject({
    pooled: { signed: 3 / 7 },
    model: { signed: 3 / 7 },
    pooledScarce: true,
    scarce: false,
  });
  const tieHalf = regimeOdds(dates(4, 0, 10), 'older', decision, 'rising');
  expect(tieHalf).toMatchObject({ pooled: { signed: 4 / 7 }, model: { signed: 0.5 }, scarce: false });
  const belowHalf = regimeOdds(dates(4, 0, 9), 'older', decision, 'rising');
  expect(belowHalf).toMatchObject({ pooledScarce: false, scarce: true });
  const poolHalf = regimeOdds(dates(7, 0, 7), 'older', decision, 'rising');
  expect(poolHalf).toMatchObject({ pooled: { signed: 0.5 }, pooledScarce: false, scarce: true });
});

it('permits only the first supported advance after fourteen elapsed starts in the selected arm', () => {
  const rows = dates(7, 0, 1);
  const odds = regimeOdds(rows, 'older', decision, 'rising');
  const short = regimeOdds(rows, 'older', decision - 1, 'rising');
  expect(short).toMatchObject({ days: 13, scarce: true, pooledScarce: true });
  for (const arm of ['pooled', 'regime'] as const) {
    expect(advanceRegime(short, true, false, arm)).toBe(false);
    expect(advanceRegime(odds, false, false, arm)).toBe(false);
    expect(advanceRegime(odds, true, false, arm)).toBe(true);
    expect(advanceRegime(odds, true, true, arm)).toBe(false);
  }
  expect(advanceRegime(odds, true, false, 'shadow')).toBe(false);
  const absent = regimeOdds(rows, 'older', decision, 'falling');
  expect(advanceRegime(absent, true, false, 'regime')).toBe(false);
  expect(advanceRegime(absent, true, false, 'pooled')).toBe(true);
  const conditional = regimeOdds(dates(7, 0, 7), 'older', decision, 'rising');
  expect(advanceRegime(conditional, true, false, 'regime')).toBe(true);
  expect(advanceRegime(conditional, true, false, 'pooled')).toBe(false);
});

it('rejects duplicate wallets, conflicting phases and impossible event sequences within an elapsed start', () => {
  for (const invalid of [
    [label(0), label(0)],
    [label(0), label(0, { wallet: 1, phase: 1 })],
    [label(0, { filled: true })],
    [label(0, { signed: true, positive: true })],
  ])
    expect(() => regimeOdds(invalid, 'older', decision, 'rising')).toThrow();
});
