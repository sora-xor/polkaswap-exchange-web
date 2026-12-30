// @vitest-environment node
/** Synthetic grants and generators exercise the rotation wrapper without reading any historical data. */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { beforeEach, expect, it, vi } from 'vitest';
import type { QuantReplay } from '@/features/bot-trading/quant-loop';
import { cohortTime } from '../../../../scripts/bots/smart-cohort-clock';
import type { WalletLedger } from '../../../../scripts/bots/smart-cohort-ledger';
import type { Opening, Sale } from '../../../../scripts/bots/smart-rotate-clock';
import { rotateStudy, rotationCases, rotationManifest, runRotation } from '../../../../scripts/bots/smart-rotate-study';

type Play = Parameters<typeof rotateStudy>[0];
type Data = Parameters<Play>[1];
type Options = Parameters<WalletLedger>[7];
type Market = Parameters<WalletLedger>[0];
const io = vi.hoisted(() => ({
  read: vi.fn<(file: string) => string>(),
  mkdir: vi.fn(),
  write: vi.fn<(file: string, body: string, opts: { flag: string }) => void>(),
  panels: vi.fn<() => Data>(),
  ledger: vi.fn<(work: (run: WalletLedger) => void) => void>(),
  carry: vi.fn<(work: (play: Play) => void) => void>(),
  ordinary: vi.fn<Play>(),
  persist: vi.fn<Play>(),
}));
vi.mock('node:fs', () => ({ mkdirSync: io.mkdir, readFileSync: io.read, writeFileSync: io.write }));
vi.mock('../../../../scripts/bots/smart-cohort-panels', () => ({ cohortPanels: io.panels }));
vi.mock('../../../../scripts/bots/smart-cohort-ledger', () => ({ withCohortLedger: io.ledger }));
vi.mock('../../../../scripts/bots/smart-cohort-carry', () => ({ withCarryReplay: io.carry }));
vi.mock('../../../../scripts/bots/smart-cohort-phase', () => ({ phaseReplay: io.ordinary }));
vi.mock('../../../../scripts/bots/smart-execution', () => ({ executionResult: vi.fn() }));
vi.mock('../../../../scripts/bots/smart-latency-history', () => ({ GrantHistory: vi.fn() }));
vi.mock('../../../../scripts/bots/smart-validation-replay', () => ({}));

const files = [
  'docs/reports/smart-rotate/protocol.md',
  'docs/reports/smart-cohort/evidence.sha256',
  ...['clock', 'equity', 'study'].map((n) => 'scripts/bots/smart-rotate-' + n + '.ts'),
];
const seal = files.map((f) => createHash('sha256').update(f).digest('hex') + '  ' + f + '\n').join('');
const data = { strategy: { name: 'synthetic' }, rates: { sellSwapFeePercent: '0.6' } } as unknown as Data;
const hour = 3600000,
  start = 200 * hour;
const decisions = { offers: 0, watched: 0, compared: 0, confirmed: 0, admittedAfterConfirmation: 0 };
const designs = rotationCases();
const shared = designs.find((c) => c.carry && c.mode === 'round' && c.schedule.primary && c.schedule.users === 5)!;
const account: QuantReplay = {
  fills: [],
  failedFills: [],
  trades: 0,
  returnPercent: '0',
  drawdownPercent: '0',
  equity: [],
  maxImpactPercent: '0',
};
const quoteBook = Object.freeze({ at: start, x: 600n, t: 900n });
const receiptBook = Object.freeze({ at: start + 30000, x: 1600n, t: 1900n });

beforeEach(() => {
  vi.resetAllMocks();
  io.read.mockImplementation((f) => (f === 'docs/reports/smart-rotate/protocol.sha256' ? seal : f));
  io.panels.mockReturnValue(data);
  io.ledger.mockImplementation((work) => work(actor));
  io.carry.mockImplementation((work) => work(io.persist));
  io.ordinary.mockReturnValue({ outcomes: [], decisions });
  io.persist.mockReturnValue({ outcomes: [], decisions });
});

/** Supply a quote, an exact entry comparison and two full sale offers, then finish at the cutoff. */
const actor: WalletLedger = function* (m, c, from, to, r, p, v, opts): ReturnType<WalletLedger> {
  const { observePatience, observeReplacement } = opts as unknown as {
    observePatience: (e: Opening) => void;
    observeReplacement: (e: Sale) => void;
  };
  expect([from, to, p, v, c, r]).toEqual([1, 7, undefined, undefined, data.strategy, data.rates]);
  const first = m.timestamps[from] + opts.cohortOffset(m.timestamps[from]);
  for (let i = from; i < to; i++) {
    const at = m.timestamps[i] + opts.cohortOffset(m.timestamps[i]);
    if (i === to - 1) continue;
    const received = yield { kind: 'quote', at };
    assert.equal(received, quoteBook);
    if (i === 1) observePatience({ at, action: 'opening', timing: { action: 'watch' }, admitted: false });
    if (i === 2)
      observePatience({ at, action: 'opening', timing: { action: 'confirmed', from: first }, admitted: true });
    if (i === 3 || i === 4) observeReplacement({ at, blocked: false, partial: false });
    if (i === 2 || i === 4) {
      const credit = yield {
        kind: 'order',
        at,
        side: i === 2 ? 'buy' : 'sell',
        input: 80n,
        fee: 2n,
        minimum: 75n,
        sold: 0n,
      };
      assert.equal(credit, receiptBook);
    }
  }
  return account;
};

/** Replay two accepted grants separated by a refused one. Only approved wallets run an actor. */
const play: Play = (run, d, s, arm) => {
  assert.equal(d, data);
  assert.equal(arm, 'spread');
  const tally = { ...decisions };
  const outcomes = [start, start + 10 * hour, start + 20 * hour].map((startMs, grant) => {
    const accepted = grant !== 1;
    const m = { timestamps: Array.from({ length: 8 }, (_, j) => startMs + (j - 1) * hour) } as Market;
    const initial = Array.from(
      { length: s.users },
      (_, w) => cohortTime(s.profile, 'spread', s.seed, w, startMs).offsetMs
    );
    const sorted = [...initial].sort((a, b) => a - b);
    const rows = initial.map((offset, wallet) => {
      if (accepted) {
        const opts = {
          cohortOffset: (at: number) => cohortTime(s.profile, 'spread', s.seed, wallet, at).offsetMs,
          observePatience: (e: Opening) => {
            tally.offers++;
            if (e.timing?.action === 'watch') tally.watched++;
            if (e.timing?.from !== undefined) tally.compared++;
            if (e.timing?.action === 'confirmed') {
              tally.confirmed++;
              if (e.admitted) tally.admittedAfterConfirmation++;
            }
          },
        } as unknown as Options;
        const events = run(m, d.strategy, 1, 7, d.rates, undefined, undefined, opts);
        const times: number[] = [];
        const orders: string[] = [];
        let step = events.next();
        while (!step.done) {
          const e = step.value;
          if (e.kind === 'quote') times.push(e.at);
          else {
            assert.equal(e.at, times.at(-1));
            assert.equal(e.minimum, 75n);
            orders.push(e.side);
          }
          step = events.next(e.kind === 'quote' ? quoteBook : receiptBook);
        }
        assert.equal(step.value, account);
        assert.deepEqual(orders, ['buy', 'sell']);
        const slot = (n: number) => sorted[(sorted.indexOf(offset) + n) % sorted.length];
        assert.deepEqual(
          times,
          [offset, offset, slot(2), slot(2), slot(4)].map((ms, h) => startMs + h * hour + ms)
        );
      }
      return {
        arm,
        wallet,
        accepted,
        startMs,
        cycles: accepted ? 1 : 0,
        fills: accepted ? 2 : 0,
        open: false,
        panel: 'synthetic',
        phase: 0,
        scenario: s.name,
        cashXor: '0',
        markedXor: '0',
        feesXor: '0',
        drawdownBps: 0,
        failures: 0,
        failedBuys: 0,
        failedSales: 0,
        pending: false,
        collisions: 0,
        collisionMisses: 0,
      };
    });
    return { startMs, rows, traces: [] };
  });
  return { outcomes, decisions: tally };
};

it('puts eight long calendars first and partitions all 282 comparisons without duplicating schedules', () => {
  expect(designs).toHaveLength(282);
  expect(designs.slice(0, 8).every((c) => c.schedule.calendar === 'daily')).toBe(true);
  expect(designs.slice(8).some((c) => c.schedule.calendar === 'daily')).toBe(false);
  for (const mode of ['round', 'minute']) {
    const selected = designs.filter((c) => c.mode === mode);
    const ordinary = selected.filter((c) => !c.carry);
    const carried = selected.filter((c) => c.carry);
    expect(new Set(ordinary.map((c) => c.schedule.name)).size).toBe(81);
    expect(new Set(carried.map((c) => c.schedule.name)).size).toBe(60);
    expect(carried.filter((c) => c.schedule.primary)).toHaveLength(24);
    expect(carried.filter((c) => c.schedule.isolated)).toHaveLength(2);
    expect(carried.filter((c) => c.schedule.calendar === 'quarter' && c.schedule.users === 5)).toHaveLength(32);
  }
});

it('forwards quote, order, receipt, result and observer values while separating wallets and grants', () => {
  const result = rotateStudy(play, actor, data, shared);
  expect(result.logs).toHaveLength(10);
  expect(result.decisions).toEqual({
    offers: 20,
    watched: 10,
    compared: 10,
    confirmed: 10,
    admittedAfterConfirmation: 10,
  });
  for (const [i, log] of result.logs.entries()) {
    expect(log).toMatchObject({
      wallet: i % 5,
      startMs: start + (i < 5 ? 0 : 20 * hour),
      watched: [0],
      compared: [1],
      confirmed: [1],
      admitted: [1],
      sales: [2],
      missing: [5],
      quotes: 5,
    });
  }
  expect(result.outcomes[1].rows.every((r) => !r.accepted)).toBe(true);
  expect(result.outcomes.every((g) => g.rows.every((r) => r.arm === 'round'))).toBe(true);
});

it('rejects mismatched starting offsets before the wallet sees a quote', () => {
  const wrong: Play = (wrap, d, s, arm) =>
    play(
      (m, c, from, to, r, p, v, opts) => wrap(m, c, from, to, r, p, v, { ...opts, cohortOffset: () => -1 }),
      d,
      s,
      arm
    );
  const spy = vi.fn(actor);
  expect(() => rotateStudy(wrong, spy, data, shared)).toThrow();
  expect(spy).not.toHaveBeenCalled();
});

it('rejects an omitted reserved request even when the ledger looked up its offset', () => {
  const skip: WalletLedger = function* (m, _c, from, _to, _r, _p, _v, opts): ReturnType<WalletLedger> {
    const close = m.timestamps[from];
    const at = close + opts.cohortOffset(close);
    yield { kind: 'quote', at };
    const watch = opts.observePatience as unknown as (e: Opening) => void;
    watch({ action: 'opening', at, admitted: false, timing: { action: 'watch' } });
    opts.cohortOffset(close + hour);
    opts.cohortOffset(close + 2 * hour);
    return account;
  };
  expect(() => rotateStudy(play, skip, data, shared)).toThrow(/Missing reserved request/);
});

it('checks carried partial sales, grant and wallet identity, and all original observer counts', () => {
  const mutate =
    (edit: (r: ReturnType<Play>) => void): Play =>
    (...args) => {
      const result = play(...args);
      edit(result);
      return result;
    };
  const partial = mutate((r) => r.outcomes[0].rows[0].fills++);
  expect(() => rotateStudy(partial, actor, data, shared)).toThrow(/partial sale/);
  expect(() => rotateStudy(partial, actor, data, { ...shared, carry: false })).not.toThrow();
  expect(() =>
    rotateStudy(
      mutate((r) => r.outcomes[0].startMs++),
      actor,
      data,
      shared
    )
  ).toThrow();
  expect(() =>
    rotateStudy(
      mutate((r) => r.outcomes[0].rows.reverse()),
      actor,
      data,
      shared
    )
  ).toThrow();
  expect(() =>
    rotateStudy(
      mutate((r) => r.outcomes.pop()),
      actor,
      data,
      shared
    )
  ).toThrow();
  for (const key of ['watched', 'compared', 'confirmed', 'admittedAfterConfirmation'] as const)
    expect(() =>
      rotateStudy(
        mutate((r) => r.decisions[key]++),
        actor,
        data,
        shared
      )
    ).toThrow();
});

it('hashes only the declared inputs and rejects changed sources before or after a replay', () => {
  expect(rotationManifest()).toBe(seal);
  expect(io.read.mock.calls.map(([f]) => f)).toEqual(files);
  io.read.mockReturnValueOnce('stale');
  expect(() => runRotation('out', 0, 282)).toThrow();
  expect(io.panels).not.toHaveBeenCalled();
  expect(io.write).not.toHaveBeenCalled();
  io.write.mockImplementationOnce(() => {
    io.read.mockReturnValue('changed during replay');
  });
  expect(() => runRotation('out', 0, 282)).toThrow();
  expect(io.write).toHaveBeenCalledOnce();
});

it('routes each complete shard to the matching replay and writes exclusive mode-specific files', () => {
  const count = 7;
  for (let i = 0; i < count; i++) runRotation('out', i, count);
  expect(io.panels).toHaveBeenCalledTimes(count);
  expect(io.ordinary).toHaveBeenCalledTimes(162);
  expect(io.persist).toHaveBeenCalledTimes(120);
  expect(io.write).toHaveBeenCalledTimes(designs.length);
  const order = Array.from({ length: count }, (_, p) => designs.filter((_, i) => i % count === p)).flat();
  for (const [i, [file, body, opts]] of io.write.mock.calls.entries()) {
    const design = order[i];
    expect(file).toBe(
      'out/' + (design.carry ? 'carry' : 'ordinary') + '/' + design.mode + '/' + design.schedule.name + '.json'
    );
    expect(opts).toEqual({ flag: 'wx' });
    expect(JSON.parse(body)).toEqual({ ...design, decisions, logs: [], outcomes: [] });
  }
  for (const [carry, fn] of [
    [true, io.persist],
    [false, io.ordinary],
  ] as const) {
    expect(fn.mock.calls.map(([, d, s, mode]) => [d, s.name, mode])).toEqual(
      order.filter((c) => c.carry === carry).map((c) => [data, c.schedule.name, 'spread'])
    );
  }
});

it('rejects invalid shards before reading a manifest or creating a directory', () => {
  for (const [part, count] of [
    [0, 0],
    [-1, 1],
    [1, 1],
    [0, 283],
    [0.5, 1],
    [0, 1.5],
    [NaN, 2],
  ])
    expect(() => runRotation('out', part, count)).toThrow();
  expect(io.read).not.toHaveBeenCalled();
  expect(io.mkdir).not.toHaveBeenCalled();
  expect(io.ledger).not.toHaveBeenCalled();
});
