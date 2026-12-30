// @vitest-environment node
/** Exact votes and expiry boundaries for the first-proposal model. */
import { expect, it } from 'vitest';
import {
  calibratedDepth,
  screenExamples,
  trainingBlocks,
  type Example,
} from '../../../../scripts/bots/smart-calibrate-model';
import { splitForecast } from '../../../../scripts/bots/smart-split-model';
import { trailingBid } from '../../../../scripts/bots/smart-patience-rule';
import { HOUR } from '../../../../scripts/bots/smart-window-model';

const start = 2000 * HOUR,
  first = start - 862 * HOUR;
const terms = {
  x: 100000n,
  t: 100000n,
  opening: true,
  ceiling: 1500n,
  maximum: 3000n,
  gain: 0n,
  lotCap: 2000n,
  available: 2000n,
  limitBps: 400n,
  remainingMs: 336 * HOUR,
  costs: { buyRate: 0n, sellRate: 0n, slip: 5n * 10n ** 17n, buyFee: 100n, sellFee: 100n },
};
const reserves = Array<bigint>(503).fill(terms.x);
const input = 1000n,
  minimum = trailingBid(input, terms.x, terms.t, terms.costs);
const raw = splitForecast(
  {
    input,
    minimum,
    admitted: false,
    watching: false,
    estimateMs: HOUR,
    elapsedMs: HOUR,
    target: minimum,
    floor: minimum - 1n,
  },
  reserves,
  reserves,
  terms
);
const book = {
  ...raw,
  now: { ...raw.now, fillBps: 6000 },
  later: { ...raw.later, fillBps: 4000, unsignedBps: 4000 },
  full: {
    ...raw.full,
    now: { ...raw.full.now, winBps: 6000, cash: '20', trimmed: '12' },
    later: { ...raw.full.later, winBps: 2000 },
    risk: '100',
    pairedRisk: '100',
    delta: '10',
    robustNow: '8',
    pairedDelta: '1',
    wait: true,
  },
};
const win: Example = {
  start: first,
  at: first + HOUR,
  scenario: 'delay',
  kind: 'idle',
  split: book.later,
  now: { at: first + HOUR, outcome: 'won', actualXor: '1', failedSales: 0 },
  later: { at: null, outcome: 'idle', actualXor: '0', failedSales: 0 },
};
const loss: Example = {
  ...win,
  at: first + 2 * HOUR,
  now: { at: first + 2 * HOUR, outcome: 'open', actualXor: '-0.0000000000000003', failedSales: 1 },
  later: { at: first + 3 * HOUR, outcome: 'stale', actualXor: '-0.0000000000000001', failedSales: 0 },
};
const samples = (rows: Example[]) => trainingBlocks(rows, start, false, false, 'delay');
const forecast = (rows: Example[], lag = HOUR) => calibratedDepth(book, 'full', samples(rows), lag, 100n);

it('loads one original first quote per approved start with a proposal at each delayed depth', () => {
  const rows = screenExamples();
  expect(rows.length).toBe(232);
  for (const scenario of ['delay', 'delayHalf']) {
    const g = rows.filter((r) => r.scenario === scenario);
    expect(new Set(g.map((r) => r.start)).size).toBe(116);
    expect(g.every((r) => r.start <= r.at && r.at < r.start + 312 * HOUR)).toBe(true);
  }
});
it('admits exact cutoff equality and never observes decision or outcome fields across the embargo', () => {
  const unsafe = {
    ...win,
    start: first + 1,
    get kind(): Example['kind'] {
      throw new Error('not mature');
    },
    get now(): Example['now'] {
      throw new Error('not mature');
    },
  };
  const h = samples([
    win,
    unsafe,
    { ...win, scenario: 'delayHalf' },
    { ...win, kind: 'signed' },
    { ...win, split: { ...win.split, fillBps: 5000 } },
  ]);
  expect(h).toEqual({ cutoff: first + 336 * HOUR, through: first + 336 * HOUR, blocks: [[[win]]] });
  expect(() => samples([{ ...win, at: first + 336 * HOUR }])).toThrow();
});
it('keeps cold probabilities and requires a positive robust edge even when projections are favorable', () => {
  expect(forecast([])).toMatchObject({
    nowFill: 6000,
    nowWin: 6000,
    sign: 6000,
    laterFill: 4000,
    blocks: 0,
    hours: 0,
    through: null,
    cash: '20',
    delta: '10',
    robustNow: '12',
    robustDelta: '8',
    enter: true,
    wait: false,
  });
  for (const changes of [{ pairedDelta: '0' }, { robustNow: '0' }, { risk: '101' }, { pairedRisk: '101' }]) {
    const prior = { ...book, full: { ...book.full, ...changes } };
    expect(calibratedDepth(prior, 'full', samples([]), HOUR, 100n).enter).toBe(false);
  }
  expect(() => forecast([], 0)).toThrow();
  expect(() => calibratedDepth(book, 'half', { ...samples([]), through: start }, HOUR, 100n)).toThrow();
});
it('caps historical gains at one fee and subtracts the best block separately from the trimmed prior', () => {
  expect(forecast([win])).toMatchObject({
    nowFill: 8000,
    nowWin: 8000,
    sign: 3000,
    laterFill: 2000,
    cash: '60',
    delta: '55',
    robustNow: '6',
    robustDelta: '4',
    enter: true,
  });
  expect(forecast([win], HOUR / 2)).toMatchObject({ nowFill: 7333, sign: 4000, cash: '46', delta: '40' });
  expect(forecast([win, { ...win, at: win.at - 336 * HOUR, start: first - 336 * HOUR }])).toMatchObject({
    blocks: 2,
    hours: 2,
    cash: '73',
    robustNow: '37',
    robustDelta: '36',
  });
});
it('counts open lots as fills, retains every loss and distinguishes an unsigned expiry from a paid miss', () => {
  const f = forecast([win, loss]);
  expect(f).toEqual(forecast([win, win, win, loss]));
  expect(f).toMatchObject({
    blocks: 1,
    hours: 2,
    nowFill: 8000,
    nowWin: 5500,
    sign: 5500,
    laterFill: 2000,
    cash: '-40',
    delta: '-20',
    robustNow: '-44',
    robustDelta: '-21',
    enter: false,
  });
  const defer = { ...loss, now: { ...loss.now, outcome: 'stale' as const }, later: { ...win.now, at: loss.at + HOUR } };
  expect(forecast([defer])).toMatchObject({ nowFill: 3000, laterFill: 7000, laterWin: 6000, wait: true });
});
