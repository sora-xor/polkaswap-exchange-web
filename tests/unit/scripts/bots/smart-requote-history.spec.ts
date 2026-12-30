// @vitest-environment node
/** A past signing label becomes available only after the entire grant ends. */
import { expect, it } from 'vitest';
import { earlierSessions } from '../../../../scripts/bots/smart-requote-history';
import { HOUR, HOURS, xor } from '../../../../scripts/bots/smart-validation-replay';

type Trial = Parameters<typeof earlierSessions>[0][number];

/** Three older grants with one expiry between two paid misses, then a panel reset. */
function example() {
  const starts = Array.from({ length: 4 }, (_, i) => (1 + i * HOURS) * HOUR);
  const outcomes = starts.map((startMs, i) => ({
    startMs,
    rows: [{ accepted: true, panel: i === 3 ? 'recent' : 'older' }],
    traces:
      i === 1
        ? []
        : [
            {
              wallet: 0,
              side: 'buy',
              status: 'failed',
              fee: '100',
              input: i === 0 ? '4970' : '9940',
              quotedAt: startMs + 2 * HOUR,
              due: startMs + 2 * HOUR + 1,
            },
          ],
  }));
  const bid = {
    sizes: { meanSignMs: HOUR, meanInput: '10000', unsigned: 0 },
    full: { later: { cash: '1000' } },
    half: { later: { cash: '0' } },
  };
  const checks = starts.map((startMs, i) => ({
    startMs,
    at: startMs + HOUR,
    wallet: 0,
    advanced: false,
    input: i === 2 ? '20000' : '10000',
    forecast: { paths: 1, fixed: bid, variable: bid },
  }));
  return {
    mode: 'shadow',
    policy: 'guard',
    replay: { schedule: { primary: true, depth: 50 }, outcomes },
    checks,
  } as unknown as Trial;
}

it('predicts from completed watches only and scales the ratio against the new principal', () => {
  const trial = example();
  const r = earlierSessions([trial]);
  expect(r).toMatchObject({ skipped: 2, scored: 2, starts: 2, signed: 1, comparable: 1, comparableStarts: 1 });
  // Forecasts are 1 and 1/2. Cash errors are 100 and 50 atoms.
  expect(r.history).toEqual({
    meanSignProbability: 0.75,
    signBrier: 0.625,
    meanAbsoluteCashErrorXor: xor(75n),
    meanAbsoluteInputErrorXor: '0',
    meanAbsoluteSignHoursError: 0,
  });
  expect(r.variable.meanAbsoluteCashErrorXor).toBe(xor(50n));
  expect(r.fixed).toEqual(r.variable);
  expect(earlierSessions([trial, trial]).history).toEqual(r.history);
  trial.checks.splice(0, 1);
  expect(earlierSessions([trial])).toMatchObject({
    comparable: 0,
    history: { meanAbsoluteInputErrorXor: null, meanSignProbability: 0 },
  });
});
it('rejects overlapping grants, intervened paths and unresolved buy labels', () => {
  const overlap = example();
  overlap.checks[1].startMs--;
  overlap.replay.outcomes[1].startMs--;
  expect(() => earlierSessions([overlap])).toThrow(/Unfinished prior grant/);
  expect(() => earlierSessions([{ ...example(), mode: 'active' }])).toThrow();
  const pending = example();
  pending.replay.outcomes[0].traces[0].status = 'pending';
  expect(() => earlierSessions([pending])).toThrow();
});
