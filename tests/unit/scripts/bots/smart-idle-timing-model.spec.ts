// @vitest-environment node
/** Synthetic matched price paths, all in integer base units. */
import { expect, it, vi } from 'vitest';
import {
  idleForecast,
  nextHourBid,
  substituteOdds,
  timingBook,
  timingDepth,
} from '../../../../scripts/bots/smart-idle-timing-model';
import { trailingBid } from '../../../../scripts/bots/smart-patience-rule';

vi.mock('../../../../scripts/bots/smart-validation-replay', () => ({ HOUR: 3600000, HOURS: 336 }));

const hour = 3600000,
  duration = hour * 336;
const terms = {
  x: 1000000n,
  t: 2000000n,
  opening: true,
  maximum: 5000n,
  ceiling: 5000n,
  lotCap: 10000n,
  available: 2000n,
  limitBps: 500n,
  gain: 0n,
  remainingMs: 72 * hour,
  costs: { buyFee: 100n, sellFee: 100n, buyRate: 6n * 10n ** 17n, sellRate: 6n * 10n ** 17n, slip: 5n * 10n ** 17n },
};
const input = 2000n,
  minimum = trailingBid(input, terms.x, terms.t, terms.costs);
const quote = { input, minimum, floor: minimum - 1n, elapsedMs: hour, estimateMs: hour };
const prior = { groups: 0, replaced: 0 };
const xs = Array<bigint>(503).fill(1000000n);
const ts = xs.slice();
const grant = { startMs: 4 * duration, panel: 'older', phase: 0 };

it('counts only prior expired groups with the same phase and panel, one vote per group', () => {
  const gone = { ...grant, startMs: grant.startMs - duration, replaced: true };
  const votes = [gone, { ...gone, startMs: duration, replaced: false }];
  const future = {
    ...gone,
    startMs: gone.startMs + 1,
    get replaced(): boolean {
      throw new Error('lookahead');
    },
  };
  const rows = [future, { ...gone, phase: 2 }, { ...gone, panel: 'recent' }, ...votes];
  expect(substituteOdds(rows, grant)).toEqual({ groups: 2, replaced: 1 });
  expect(() => substituteOdds([...votes, gone], grant)).toThrow();
  expect(substituteOdds([future], grant)).toEqual(prior);
});

it('preserves relative purchase lags, transitions over a day and excludes the current close', () => {
  const changed = ts.slice();
  changed[302] = 1100000n;
  const book = timingBook(xs, changed, 300, terms);
  expect(book(0)).toEqual({ x: terms.x, t: terms.t });
  expect(book(2).t).toBe(2200000n);
  expect(book(13).t).toBe(1500000n);
  expect(book(24).t).toBe(1000000n);
  expect(book(71)).toEqual(book(24));
  for (const h of [-1, 1.5, 72]) expect(() => book(h)).toThrow();
  expect(() => timingBook(xs, ts, 500, terms)(2)).toThrow();
});

it('rejects projected replacements on expiry, undersized quotes, excessive impact and excess lots', () => {
  expect(nextHourBid(quote, terms, terms)).toBe(true);
  expect(nextHourBid(quote, { ...terms, remainingMs: 26 * hour }, terms)).toBe(false);
  expect(nextHourBid(quote, { ...terms, remainingMs: 26 * hour + 1 }, terms)).toBe(true);
  expect(nextHourBid(quote, terms, { ...terms, t: terms.t / 2n })).toBe(false);
  expect(nextHourBid(quote, { ...terms, limitBps: 1n }, terms)).toBe(false);
  expect(nextHourBid(quote, { ...terms, lotCap: minimum }, terms)).toBe(false);
  expect(() => nextHourBid({ ...quote, floor: 0n }, terms, terms)).toThrow();
});

const now = {
  cash: '101',
  trimmed: '3',
  signedBps: 10000,
  meanWaitMs: 0,
  winBps: 5001,
  openBps: 0,
  debit: '0',
  missBps: 0,
  failuresPer10000: 0,
  failedSaleFees: '0',
};
const later = { ...now, cash: '40', signedBps: 2000, winBps: 2000, meanWaitMs: hour };

it('scales a conditional replacement payoff by its smoothed chance and rounds up', () => {
  const score = timingDepth({ now, later }, prior, 100n, 5, 1);
  expect(score).toMatchObject({ wait: '100', reason: 'enter' });
  expect(timingDepth({ now, later }, { groups: 1, replaced: 1 }, 100n, 5, 1)).toMatchObject({
    wait: '134',
    reason: 'wait',
  });
  expect(timingDepth({ now: { ...now, cash: '100' }, later }, prior, 100n, 5, 1).reason).toBe('wait');
  expect(timingDepth({ now, later: { ...later, cash: '-1' } }, prior, 100n, 5, 1).wait).toBe('0');
  expect(() => timingDepth({ now, later }, prior, 100n, 5, 6)).toThrow();
});

it('keeps profit, concentration and stranded cash gates when no replacement is projected', () => {
  const reason = (change: Partial<typeof now>) =>
    timingDepth({ now: { ...now, ...change }, later: { ...later, cash: '0', signedBps: 0 } }, prior, 100n, 5, 0).reason;
  expect(reason({ winBps: 5000 })).toBe('profit');
  expect(reason({ trimmed: '0' })).toBe('concentration');
  expect(reason({ debit: '101' })).toBe('inventory');
  expect(reason({ debit: '100' })).toBe('enter');
});

it('settles the same full and half depth paths with a common inclusion lag, keeping the age gate strict', () => {
  for (const estimateMs of [hour, hour / 2, 12000]) {
    const score = idleForecast({ ...quote, estimateMs }, xs, ts, terms, prior);
    expect(score.paths).toBeGreaterThan(1);
    expect(score.eligible).toBe(score.paths);
    for (const d of [score.full, score.half]) {
      expect(d.now.winBps).toBe(10000);
      expect(d.later.meanWaitMs).toBe(hour);
      expect(d.reason).toBe('enter');
    }
    expect(score.enter).toBe(true);
  }
  const terminal = idleForecast(quote, xs, ts, { ...terms, remainingMs: 26 * hour }, prior);
  expect(terminal.eligible).toBe(0);
  expect(terminal.half.later.signedBps).toBe(0);
  expect(terminal.full.wait).toBe('0');
  expect(() => idleForecast(quote, xs, ts, { ...terms, remainingMs: 25 * hour }, prior)).toThrow();
  expect(() => idleForecast({ ...quote, estimateMs: hour + 1 }, xs, ts, terms, prior)).toThrow();
});

it('rejects flat prices that cannot repay both fees', () => {
  const flat = idleForecast(
    quote,
    xs,
    ts.map(() => terms.t),
    terms,
    prior
  );
  expect(flat.enter).toBe(false);
  expect(flat.half.now.winBps).toBe(0);
  expect(BigInt(flat.full.now.cash)).toBeLessThan(0n);
});

it('charges a stale fee for a falling minimum under a full hour of lag', () => {
  const falling = ts.map((t, i) => t - BigInt(i) * 1000n);
  const score = idleForecast(quote, xs, falling, terms, prior);
  expect(score.full.now).toMatchObject({ cash: '-100', missBps: 10000, openBps: 0 });
  expect(score.half.now).toEqual(score.full.now);
  expect(score.enter).toBe(false);
});
