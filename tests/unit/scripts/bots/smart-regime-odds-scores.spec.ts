// @vitest-environment node
/** Synthetic waits, paid misses, open lots and profitable exits. */
import { expect, it } from 'vitest';
import { regimeScores } from '../../../../scripts/bots/smart-regime-odds-scores';

const wait = {
  startMs: 1,
  regime: 'up',
  signed: false,
  filled: false,
  positive: false,
  model: { signed: 0.75, filled: 0.5, positive: 0.25 },
  pooled: { signed: 0.5, filled: 0.25, positive: 0 },
  history: { signed: 0.25, filled: 0.25, positive: 0.25 },
  admission: { signed: 1, filled: 0.75, positive: 0.5 },
};
const miss = { ...wait, signed: true };
const open = { ...miss, filled: true, regime: 'down' };
const win = { ...open, positive: true, startMs: 2 };

it('scores each event on all watches and reports sorted regime groups', () => {
  const scores = regimeScores([wait, miss, open, win]);
  expect(scores).toMatchObject({
    watches: 4,
    starts: 2,
    signed: {
      events: 3,
      rate: 0.75,
      model: { mean: 0.75, brier: 0.1875 },
      pooled: { mean: 0.5, brier: 0.25 },
      admission: { mean: 1, brier: 0.25 },
      history: { mean: 0.25, brier: 0.4375 },
      none: { mean: 0, brier: 0.75 },
    },
    filled: { events: 2, rate: 0.5, model: { mean: 0.5, brier: 0.25 }, pooled: { mean: 0.25, brier: 0.3125 } },
    positive: { events: 1, rate: 0.25, model: { mean: 0.25, brier: 0.1875 }, pooled: { mean: 0, brier: 0.25 } },
    byRegime: [
      {
        regime: 'down',
        watches: 2,
        starts: 2,
        signed: { rate: 1 },
        filled: { rate: 1 },
        positive: { events: 1, rate: 0.5, model: { mean: 0.25, brier: 0.3125 }, pooled: { mean: 0, brier: 0.5 } },
      },
      { regime: 'up', watches: 2, starts: 1, signed: { rate: 0.5 }, filled: { rate: 0 }, positive: { rate: 0 } },
    ],
  });
});

it('removes the full date across regimes and weights remaining watches equally', () => {
  const scores = regimeScores([wait, miss, open, win]);
  // Positive exit gains are -1/16 on each of the three first watches, then +7/16.
  expect(scores.positive.vsPooled).toEqual({
    gain: 0.0625,
    improved: 1,
    tied: 0,
    worse: 1,
    worstLeaveOneOutGain: -0.0625,
  });
  expect(scores.positive.vsHistory).toEqual({ gain: 0, improved: 0, tied: 2, worse: 0, worstLeaveOneOutGain: 0 });
  expect(scores.signed.vsHistory).toMatchObject({ gain: 0.25, improved: 2, worstLeaveOneOutGain: 0.5 / 3 });
  expect(regimeScores([wait, open]).filled.vsPooled.worstLeaveOneOutGain).toBeNull();
});

it('rejects malformed watches and impossible event probabilities', () => {
  expect(() => regimeScores([])).toThrow();
  for (const change of [
    { startMs: 0 },
    { regime: ' ' },
    { filled: true },
    { positive: true },
    { model: { ...wait.model, signed: 1.01 } },
    { history: { ...wait.history, filled: NaN } },
    { pooled: { ...wait.pooled, positive: -0.01 } },
    { admission: { ...wait.admission, filled: 0.25 } },
  ])
    expect(() => regimeScores([{ ...wait, ...change }])).toThrow();
});
