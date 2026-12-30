// @vitest-environment node
/** The hazard enumerator, the running engine and hand-built books check the evidence helpers. Synthetic data only. */
import { expect, it, vi } from 'vitest';
import {
  boughtOdds,
  byStart,
  COSTS,
  detailOf,
  engineMinimum,
  engineRule,
  entryEdge,
  episodes,
  exitEdge,
  EXPOSURES,
  feeCeiling,
  firstExit,
  forcedExit,
  gapAt,
  inequality,
  LAST,
  logPrice,
  lotMean,
  modelExit,
  modelsFor,
  movesBefore,
  programsFor,
  scoreRows,
  sellBeforeEnd,
  shippedExit,
  truncate,
  walkLot,
  walletResults,
  type Expired,
} from '../../../../scripts/bots/smart-control-evidence';
import { exitProgram, holdProgram } from '../../../../scripts/bots/smart-control-model';
import { NETWORK } from '../../../../scripts/bots/smart-dual-margin-model';
import type { Replay } from '../../../../scripts/bots/smart-hazard-ledger';
import { ledgerLots } from '../../../../scripts/bots/smart-hazard-ledger';
import {
  buyPrice,
  lotLives,
  netInput,
  policyHurdle,
  QUOTE_OFFSET,
  salePrice,
  Tape,
  type Life,
} from '../../../../scripts/bots/smart-hazard-paths';
import { HOUR, HOURS, PRIOR, units } from '../../../../scripts/bots/smart-validation-replay';

vi.setConfig({ testTimeout: 120_000, hookTimeout: 120_000 });

const start = 1_700_000_000_000 - (1_700_000_000_000 % HOUR);
/** An 85 XOR pool whose DAI price wanders between 2.5 and 9. */
const tape = (seed: number, n = PRIOR + HOURS) => {
  let s = seed,
    price = 5;
  const xs: bigint[] = [],
    ts: bigint[] = [];
  for (let i = 0; i < n; i++) {
    s = (s * 48271) % 2147483647;
    if (s % 3) price = Math.min(9, Math.max(2.5, price * (1 + ((s % 41) - 20) / 300)));
    const root = Math.sqrt(price);
    xs.push(BigInt(Math.round((190 / root) * 1e9)) * 10n ** 9n);
    ts.push(BigInt(Math.round(190 * root * 1e9)) * 10n ** 9n);
  }
  return new Tape({ start, xs, ts });
};
const lotOn = (t: Tape, at: number, gross = units('1.09')) => ({
  at,
  last: LAST,
  gross,
  available: units('2'),
  ordinaryBps: 100n,
  launch: t.pool(PRIOR),
});

it('returns the lives of the hazard enumerator under its two rules', () => {
  let failures = 0,
    closed = 0;
  for (const seed of [3, 11, 29]) {
    const t = tape(seed);
    for (const at of [PRIOR + 5, PRIOR + 60, PRIOR + 200, PRIOR + 328])
      for (const delay of Object.values(EXPOSURES))
        for (const [rule, exit] of [
          ['policy', shippedExit],
          ['first', firstExit],
        ] as const) {
          const lot = lotOn(t, at);
          const lives = walkLot(t, lot, exit, delay);
          expect(lives).toEqual(lotLives(t, lot, rule, delay, { ...COSTS, persistent: false }));
          expect(lives.reduce((s, l) => s + l.p, 0)).toBeCloseTo(1, 12);
          failures += lives.filter((l) => l.failures).length;
          closed += lives.filter((l) => l.state === 'closed').length;
        }
  }
  expect(failures).toBeGreaterThan(20);
  expect(closed).toBeGreaterThan(20);
});

it('sells an open lot at the last quote and changes nothing else', () => {
  let changed = 0;
  for (const seed of [3, 11, 29, 31])
    for (const at of [PRIOR + 5, PRIOR + 250, PRIOR + 320]) {
      const t = tape(seed),
        lot = lotOn(t, at);
      const [kept] = walkLot(t, lot, shippedExit, EXPOSURES.floor),
        [sold] = walkLot(t, lot, forcedExit, EXPOSURES.floor);
      if (kept.state === 'closed') expect(sold).toEqual(kept);
      else {
        changed++;
        expect(sold).toMatchObject({ state: 'closed', ended: LAST - 1 });
        const own = sellBeforeEnd(t, kept.held, COSTS);
        expect(own.allowed).toBe(true);
        expect(sold.net - kept.net).toBe(own.prompt);
      }
    }
  expect(changed).toBeGreaterThan(0);
});

it('measures the gap and the moves from earlier hours only', () => {
  const t = tape(5);
  const at = PRIOR + 100;
  const { gap, level } = gapAt(t, at);
  const past = Array.from({ length: 168 }, (_, i) => logPrice(t.pool(at - 1 - i)));
  expect(level).toBeCloseTo(past.reduce((a, b) => a + b, 0) / 168, 12);
  expect(gap).toBeCloseTo(logPrice(t.pool(at)) - level, 12);
  const xs = [...t.books.xs];
  xs[at + 1] *= 3n;
  expect(gapAt(new Tape({ ...t.books, xs }), at)).toEqual({ gap, level });

  const books = Array.from({ length: t.length }, (_, i) => t.pool(i));
  const own = { startMs: start + PRIOR * HOUR, books };
  const moves = movesBefore([own], own.startMs);
  const z = books.slice(0, PRIOR).map(logPrice);
  const day = z.slice(24).map((v, i) => (v - z[i]) ** 2);
  expect(moves.sd24).toBeCloseTo(Math.sqrt(day.reduce((a, b) => a + b, 0) / day.length), 12);
  expect(moves.hours).toBe(PRIOR - 1);
  const changed = [...books];
  changed[PRIOR] = { x: 1n, t: 9n };
  expect(movesBefore([{ ...own, books: changed }], own.startMs)).toEqual(moves);
  const models = modelsFor(moves, 7);
  expect([models.walk.halfLife, models.fitted.halfLife, models.short.halfLife]).toEqual([null, 7, 15.6]);
  expect([detailOf('walk'), detailOf('long')]).toEqual([1, 2]);
});

it('follows a model exit with the hours left and the current gap', () => {
  const t = tape(11);
  const lot = lotOn(t, PRIOR + 40);
  const model = modelsFor({ sd24: 0.12, update: 0.6 }, 9);
  const orders = { exposure: 0 };
  // On a walk, waiting has no expected gain. The lot is sold at the first quote.
  const now = programsFor(t, lot, model.walk, 'walk', 'zero', orders);
  const [quick] = walkLot(t, lot, modelExit(now), EXPOSURES.floor);
  expect(quick).toMatchObject({ state: 'closed', ended: lot.at + 1 });
  // With reversion it sells at the first hour whose gap is at or below the boundary of that hour.
  const own = programsFor(t, lot, model.fitted, 'fitted', 'zero', orders);
  const [life] = walkLot(t, lot, modelExit(own), EXPOSURES.floor);
  let hour = lot.at + 1;
  while (hour < LAST && gapAt(t, hour).gap > exitEdge(own, LAST - hour).gap! + 1e-6) hour++;
  expect(life).toMatchObject({ state: 'closed', ended: hour });
  // Later books cannot change an earlier sale.
  const xs = t.books.xs.map((v, i) => (i > life.ended ? v * 2n : v));
  const [same] = walkLot(new Tape({ ...t.books, xs }), lot, modelExit(own), EXPOSURES.floor);
  expect([same.ended, same.proceeds]).toEqual([life.ended, life.proceeds]);
});

it('gives the engine minimum of the running rule while its price signals are off', () => {
  const t = tape(3);
  const lot = lotOn(t, PRIOR + 30);
  const lagMs = EXPOSURES.floor.delayMs;
  const quotedAt = t.time(lot.at) + QUOTE_OFFSET;
  const held = buyPrice(t.pool(lot.at), netInput(lot.gross), 50);
  // A short purchase lag leaves out the early-sale branch, so the hurdle is the plain target.
  const position = { openedAt: quotedAt + lagMs, purchaseMs: 0, lastReceipt: quotedAt + lagMs, history: { count: 0 } };
  let compared = 0;
  for (let hour = lot.at + 1; hour < LAST; hour++) {
    const { trend, dip, room, wide } = t.signals(hour);
    if (trend || dip || room || wide) continue;
    const pool = t.pool(hour);
    const out = salePrice(pool, held, 50, 50);
    const quote = { hour, pool, held, out, depth: 50 as const, failed: NETWORK };
    const own = policyHurdle(t, { ...lot, ordinaryBps: 10_000n }, quote, position as never, undefined);
    if (!own) continue;
    compared++;
    expect(engineMinimum(lot.gross, LAST - hour, hour - lot.at, 1, lagMs)).toBe(own.hurdle);
  }
  expect(compared).toBeGreaterThan(20);
});

it('never lets the shipped rule beat the best rule inside a model', () => {
  const model = { sd24: 0.12, update: 0.6, halfLife: 12 };
  const book = tape(3).pool(PRIOR);
  const hours = 120,
    gross = units('1.09');
  const hold = { model, book, gap: 0.2, size: gross, costs: COSTS, fee: NETWORK, exposure: 0.115, hours };
  const own = holdProgram({ ...hold, unsold: 'zero', detail: 1 });
  const rule = engineRule(own, { gross, hours, ordinaryBps: 500n, lagMs: 414_000 });
  const base = { ...own.offers, rows: own.chain.rows, hours: hours - 1, final: own.final, fee: NETWORK };
  const shipped = exitProgram({ ...base, exposure: 0.115, rule, charges: 6 });
  own.chain.gaps.forEach((_, i) =>
    expect(shipped.value[hours - 1][0][i]).toBeLessThanOrEqual(own.exit.value[hours - 1][0][i])
  );
  // A failure raises the engine's target by one charge. The best rule does not react to it.
  const target = (k: number) => engineMinimum(gross, 100, 20, k, 414_000);
  expect(target(2) - target(0)).toBe(2n * NETWORK);
});

const life = (p: number, net: bigint, marked = net, charges = 2): Life =>
  ({ p, net, marked, charges, dual: net > 0n }) as Life;

it('weights starts equally and reports the inequality', () => {
  const X = units('1');
  const rows = [
    { startMs: 0, lives: [life(0.5, X), life(0.5, -X)] },
    { startMs: 0, lives: [life(1, X)] },
    { startMs: 14 * 24 * HOUR, lives: [life(1, -X, 0n)] },
    { startMs: 28 * 24 * HOUR, lives: [life(1, X / 10n)] },
  ];
  expect(lotMean(rows[0].lives, 'net')).toBe(0n);
  const net = scoreRows(rows, 'net');
  expect(net.value).toBeCloseTo((0.5 - 1 + 0.1) / 3, 12);
  expect(net.pooled).toBeCloseTo(0.1 / 4, 12);
  expect([net.positive, net.negative]).toEqual([2, 1]);
  expect(net.withoutOne![0]).toBeCloseTo(-0.45, 12);
  expect(net.worstWithoutPair).toBeCloseTo(0.1, 12);
  expect(scoreRows(rows, 'dual').pooled).toBeCloseTo(0.625, 12);
  const q = inequality(rows, 'net');
  expect(q.win).toBeCloseTo(0.625, 12);
  expect(q.gainXor).toBeCloseTo((1.5 + 0.1) / 2.5, 12);
  expect(q.lossXor).toBeCloseTo(1, 12);
  expect(q.win * q.gainXor! - (1 - q.win) * q.lossXor!).toBeCloseTo(net.pooled, 12);
  expect(q.requiredWin).toBeCloseTo(1 / 1.64, 12);
  // A lot without a loss in value still counts as no profit.
  expect(inequality(rows, 'marked').win).toBeCloseTo(0.625, 12);
  const charge = Number(NETWORK) / 1e18;
  const fee = feeCeiling(rows, 'net');
  expect(fee.freeXor).toBeCloseTo(fee.valueXor + 2 * charge, 12);
  expect(fee.ceilingXor).toBeCloseTo(fee.freeXor / 2, 12);
  // One of three starts holds a lot whose mark includes a further charge.
  const marked = feeCeiling(rows, 'marked');
  expect(marked.charges).toBeCloseTo(2 + 1 / 3, 12);
  expect(marked.freeXor).toBeCloseTo(marked.valueXor + marked.charges * charge, 12);
  // A missed purchase is not a bought lot.
  const missed = { ...life(0.5, -X / 10n, undefined, 1), state: 'missed' as const };
  const odds = boughtOdds([{ startMs: 0, lives: [missed, life(0.5, X)] }, { startMs: 1, lives: [missed, { ...missed }] }], 'net'); // prettier-ignore
  expect(odds).toMatchObject({ missed: 0.75, win: 1, gainXor: 1, lossXor: null });
  expect(byStart([{ startMs: 1, value: 2 }])).toMatchObject({ value: 2, withoutOne: null });
});

it('ends trading at the order that never landed or took too long', () => {
  const order = (wallet: number, minute: number, side: 'buy' | 'sell', seconds = 30) =>
    ({ wallet, side, quotedAt: minute * 60_000, due: minute * 60_000 + seconds * 1000 }) as never;
  const replay = {
    outcomes: [
      {
        startMs: 7,
        rows: [],
        traces: [order(0, 1, 'buy'), order(0, 9, 'sell', 300), order(0, 20, 'buy'), order(1, 1, 'buy')],
      },
    ],
  } as unknown as Replay;
  const kept = (r: Replay) => r.outcomes[0].traces.map((o) => [o.wallet, o.quotedAt / 60_000]);
  const expired: Expired[] = [
    { startMs: 7, wallet: 0, quotedAt: 15 * 60_000 },
    { startMs: 7, wallet: 0, quotedAt: 40 * 60_000 },
    { startMs: 8, wallet: 1, quotedAt: 0 },
  ];
  expect(kept(truncate(replay, [], 'blocked'))).toHaveLength(4);
  expect(kept(truncate(replay, expired, 'blocked'))).toEqual([[0, 1], [0, 9], [1, 1]]); // prettier-ignore
  // The slow sale still counts. The purchase after it does not.
  expect(kept(truncate(replay, [], 'stopped'))).toEqual([[0, 1], [0, 9], [1, 1]]); // prettier-ignore
  expect(kept(truncate(replay, [{ startMs: 7, wallet: 0, quotedAt: 5 * 60_000 }], 'stopped'))).toEqual([[0, 1], [1, 1]]); // prettier-ignore
  expect(kept(replay)).toHaveLength(4);
});

it('adds up receipts per wallet, also after a truncation', () => {
  const t = tape(11);
  const startMs = t.time(PRIOR);
  const gross = units('1.09'),
    input = netInput(gross);
  const quotedAt = t.time(PRIOR + 3) + QUOTE_OFFSET;
  const held = buyPrice(t.pool(PRIOR + 3), input, 50);
  const receipt = { wallet: 1, fee: String(NETWORK), status: 'filled' };
  const traces = [
    { ...receipt, side: 'buy', input: String(input), output: String(held), quotedAt, due: quotedAt + 30_000 },
    { ...receipt, side: 'sell', input: String(held), output: String(gross), quotedAt: quotedAt + HOUR, due: quotedAt + HOUR + 9e4 + 1 }, // prettier-ignore
  ];
  const replay = {
    carry: false,
    schedule: { depth: 50, haircut: 50 },
    outcomes: [{ startMs, rows: [{ accepted: true }, { accepted: true }], traces }],
  } as unknown as Replay;
  const score = (r: Replay) => walletResults(r, ledgerLots(r, new Map([[startMs, t]])), new Set([startMs]));
  const [idle, active] = score(replay);
  expect(idle).toMatchObject({ net: 0n, marked: 0n, purchases: 0, open: false });
  expect(active).toMatchObject({ net: -2n * NETWORK, marked: -2n * NETWORK, purchases: 1, open: false });
  const [, stuck] = score(truncate(replay, [{ startMs, wallet: 1, quotedAt: quotedAt + HOUR }], 'blocked'));
  expect(stuck).toMatchObject({ net: -gross - NETWORK, purchases: 1, open: true });
  expect(stuck.marked - stuck.net).toBe(salePrice(t.pool(LAST), held, 50, 50) - NETWORK);
  expect(walletResults(replay, [], new Set())).toEqual([]);
});

it('counts runs and reads boundaries between grid points', () => {
  expect(episodes([])).toBe(0);
  expect(episodes([4, 5, 6, 9, 11, 12])).toBe(3);
  expect(entryEdge([0, 1, 2], [-3n, -1n, 3n])).toBeCloseTo(1.25, 12);
  expect(entryEdge([0, 1, 2], [null, 1n, 3n])).toBe(1);
  expect(entryEdge([0, 1, 2], [-1n, -1n, 0n])).toBeNull();
  expect(entryEdge([0, 1, 2], [-3n, -1n, 3n], 1)).toBeNull();
  const chain = { gaps: [0, 1, 2], rows: [] };
  const offers = { signed: [], settled: [30n, 20n, 10n].map((v) => v * 10n ** 18n) };
  const edge = (gain: (bigint | null)[]) => exitEdge({ chain, offers, exit: { gain: [[], [gain]] } } as never, 1);
  expect(edge([5n, 1n, -1n])).toEqual({ gap: 1.5, receiptXor: 15 });
  expect(edge([5n, 1n, 0n])).toEqual({ gap: 2, receiptXor: 0 });
  expect(edge([null, -1n, -2n])).toEqual({ gap: null, receiptXor: null });
});
