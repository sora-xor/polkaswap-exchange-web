// @vitest-environment node
/** Synthetic spacing checks. The fake queue supplies no market data or latency history. */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { beforeEach, expect, it, vi } from 'vitest';
import { cohortTime } from '../../../../scripts/bots/smart-cohort-clock';
import type { WalletLedger } from '../../../../scripts/bots/smart-cohort-ledger';
import type { Opening, Sale } from '../../../../scripts/bots/smart-rotate-clock';
import { rotationManifest } from '../../../../scripts/bots/smart-rotate-study';
import {
  runSpacing,
  spacedSlots,
  spacingCases,
  spacingManifest,
  spacingStudy,
} from '../../../../scripts/bots/smart-rotate-spacing';

type Play = Parameters<typeof spacingStudy>[0];
type Data = Parameters<Play>[1];
type Market = Parameters<WalletLedger>[0];
type Options = Parameters<WalletLedger>[7];
const io = vi.hoisted(() => ({
  mkdir: vi.fn(),
  write: vi.fn<(path: string, body: string, opts: { flag: string }) => void>(),
  read: vi.fn<(path: string) => string>(),
  ledger: vi.fn<(work: (run: WalletLedger) => void) => void>(),
  panels: vi.fn<() => Data>(),
  ordinary: vi.fn<Play>(),
  persist: vi.fn<Play>(),
  carry: vi.fn<(work: (run: Play) => void) => void>(),
}));
vi.mock('node:fs', () => ({ readFileSync: io.read, writeFileSync: io.write, mkdirSync: io.mkdir }));
vi.mock('../../../../scripts/bots/smart-cohort-ledger', () => ({ withCohortLedger: io.ledger }));
vi.mock('../../../../scripts/bots/smart-cohort-phase', () => ({ phaseReplay: io.ordinary }));
vi.mock('../../../../scripts/bots/smart-cohort-carry', () => ({ withCarryReplay: io.carry }));
vi.mock('../../../../scripts/bots/smart-cohort-panels', () => ({ cohortPanels: io.panels }));
vi.mock('../../../../scripts/bots/smart-execution', () => ({ executionResult: vi.fn() }));
vi.mock('../../../../scripts/bots/smart-latency-history', () => ({ GrantHistory: vi.fn() }));
vi.mock('../../../../scripts/bots/smart-validation-replay', () => ({}));

const folder = 'docs/reports/smart-rotate/';
const spacingFiles = [folder + 'protocol.sha256', folder + 'spacing.md', 'scripts/bots/smart-rotate-spacing.ts'];
const hour = 3600000;
const start = 20 * hour;
const data = {} as Data;
const cases = spacingCases();
const empty = { offers: 0, watched: 0, compared: 0, confirmed: 0, admittedAfterConfirmation: 0 };
const market = { timestamps: Array.from({ length: 7 }, (_, i) => start + (i - 1) * hour) } as Market;
const account = { trades: 0, fills: [], equity: [], maxImpactPercent: '0', returnPercent: '0', drawdownPercent: '0' };
let protocol: string;
let spacing: string;
beforeEach(() => {
  vi.resetAllMocks();
  io.read.mockImplementation((path) => path);
  protocol = rotationManifest();
  spacing = spacingFiles
    .map(
      (f) =>
        createHash('sha256')
          .update(f === spacingFiles[0] ? protocol : f)
          .digest('hex') +
        '  ' +
        f +
        '\n'
    )
    .join('');
  io.read.mockImplementation((path) =>
    path === folder + 'protocol.sha256' ? protocol : path === folder + 'spacing.sha256' ? spacing : path
  );
  io.panels.mockReturnValue(data);
  io.ledger.mockImplementation((work) => work(actor));
  io.carry.mockImplementation((work) => work(io.persist));
  io.ordinary.mockReturnValue({ outcomes: [], decisions: empty });
  io.persist.mockReturnValue({ outcomes: [], decisions: empty });
});

/** Watch one opening, confirm and buy, hold a full sale quote, then sign it. */
const actor: WalletLedger = function* (m, _c, from, to, _r, _p, _v, opts): ReturnType<WalletLedger> {
  const observer = opts as unknown as { observePatience: (e: Opening) => void; observeReplacement: (s: Sale) => void };
  assert.equal(m, market);
  for (let i = from; i < to; i++) {
    const close = m.timestamps[i];
    const at = close + opts.cohortOffset(close);
    if (at > m.timestamps[to - 1]) continue;
    const book = yield { kind: 'quote', at };
    assert.deepEqual(book, { at, x: 1200n, t: 4000n });
    if (i === 1) observer.observePatience({ at, action: 'opening', admitted: false, timing: { action: 'watch' } });
    if (i === 2)
      observer.observePatience({
        at,
        action: 'opening',
        admitted: true,
        timing: { action: 'confirmed', from: at - hour },
      });
    if (i === 3 || i === 4) observer.observeReplacement({ at, blocked: false, partial: false });
    if (i === 2 || i === 4) {
      assert.equal(close + opts.cohortOffset(close), at);
      const receipt = yield {
        kind: 'order',
        at,
        side: i === 2 ? 'buy' : 'sell',
        input: 20n,
        fee: 3n,
        minimum: 7n,
        sold: 0n,
      };
      assert.deepEqual(receipt, { at: at + 12000, x: 1300n, t: 3500n });
    }
  }
  return account;
};

/** Start all wallets before interleaving their events in a synthetic queue. */
function batch(times: number[][], wrong = false): Play {
  return (run, d, s, arm) => {
    assert.equal(arm, 'spread');
    const decisions = { ...empty };
    const actors = Array.from({ length: s.users }, (_, w) => {
      times[w] = [];
      const opts = {
        cohortOffset: (close: number) => (wrong ? -1 : cohortTime(s.profile, 'spread', s.seed, w, close).offsetMs),
        observePatience: (e: Opening) => {
          decisions.offers++;
          if (e.timing?.action === 'watch') decisions.watched++;
          if (e.timing?.from !== undefined) decisions.compared++;
          if (e.timing?.action === 'confirmed') decisions.confirmed++;
          if (e.admitted) decisions.admittedAfterConfirmation++;
        },
      } as unknown as Options;
      return run(market, d.strategy, 1, 7, d.rates, undefined, undefined, opts);
    });
    const steps = actors.map((a) => a.next());
    while (steps.some((e) => !e.done)) {
      for (const [w, step] of steps.entries()) {
        if (step.done) continue;
        const event = step.value;
        if (event.kind === 'quote') {
          times[w].push(event.at);
          steps[w] = actors[w].next({ at: event.at, x: 1200n, t: 4000n });
        } else {
          assert.equal(event.at, times[w].at(-1));
          assert.equal(event.side, times[w].length === 2 ? 'buy' : 'sell');
          steps[w] = actors[w].next({ at: event.at + 12000, x: 1300n, t: 3500n });
        }
      }
    }
    const rows = steps.map((step, wallet) => {
      assert.equal(step.value, account);
      return {
        wallet,
        arm,
        accepted: true,
        startMs: start,
        scenario: s.name,
        panel: 'synthetic',
        phase: 0,
        cashXor: '0',
        markedXor: '0',
        feesXor: '0',
        drawdownBps: 0,
        fills: 2,
        cycles: 1,
        failures: 0,
        open: false,
        pending: false,
        failedBuys: 0,
        failedSales: 0,
        collisions: 0,
        collisionMisses: 0,
      };
    });
    return { decisions, outcomes: [{ startMs: start, rows, traces: [] }] };
  };
}

it('assigns five or ten midpoints by initial rank, breaking equal offsets by wallet index', () => {
  const input = Object.freeze([7000, 3000, 7000, 899000, 0]);
  expect(spacedSlots(input)).toEqual([450000, 270000, 630000, 810000, 90000]);
  expect(spacedSlots(Array(10).fill(8000))).toEqual(Array.from({ length: 10 }, (_, i) => 45000 + 90000 * i));
  expect(spacedSlots([9000, 8000, 7000, 6000, 5000, 4000, 3000, 2000, 1000, 0])).toEqual(
    Array.from({ length: 10 }, (_, i) => 855000 - 90000 * i)
  );
});

it('rejects unsupported groups and invalid or fractional seconds', () => {
  for (const n of [0, 1, 4, 6, 11]) expect(() => spacedSlots(Array(n).fill(0))).toThrow();
  for (const v of [NaN, Infinity, -1000, 900000, 123, 1000.5]) expect(() => spacedSlots([v, 0, 0, 0, 0])).toThrow();
});

it.each([5, 10])(
  'uses matched initial assignments for %i wallets and holds the hourly entry and sale comparisons',
  (users) => {
    const first: number[][] = [];
    for (const mode of ['steady', 'spaced'] as const) {
      const design = cases.find((d) => d.mode === mode && d.schedule.users === users && d.schedule.primary && d.carry)!;
      const times: number[][] = [];
      const result = spacingStudy(batch(times), actor, data, design);
      expect(result.decisions).toEqual({
        offers: 2 * users,
        watched: users,
        compared: users,
        confirmed: users,
        admittedAfterConfirmation: users,
      });
      expect(result.outcomes[0].rows.every((r) => r.arm === mode)).toBe(true);
      first.push(times.map((t) => t[0]));
      const width = 900000 / users;
      expect(times.map((t) => t[0] - start).sort((a, b) => a - b)).toEqual(
        Array.from({ length: users }, (_, i) => width * (i + 0.5))
      );
      for (const [wallet, t] of times.entries()) {
        const offset = t[0] - start;
        const expected = [0, 0, 2, 2, 4].map(
          (slot, h) => start + h * hour + ((offset + (mode === 'spaced' ? slot * width : 0)) % 900000)
        );
        expect(t).toEqual(expected);
        expect(result.logs[wallet]).toMatchObject({
          wallet,
          firstMs: offset,
          quotes: 5,
          watched: [0],
          confirmed: [1],
          compared: [1],
          admitted: [1],
          sales: [2],
          missing: [5],
        });
      }
    }
    expect(first[1]).toEqual(first[0]);
  }
);

it('rejects a wrong wallet clock and disallows carried partial fills', () => {
  const design = cases.find((c) => c.carry)!;
  expect(() => spacingStudy(batch([], true), actor, data, design)).toThrow();
  const partial: Play = (...args) => {
    const result = batch([])(...args);
    result.outcomes[0].rows[0].fills++;
    return result;
  };
  expect(() => spacingStudy(partial, actor, data, design)).toThrow(/partial sale/);
  expect(() => spacingStudy(partial, actor, data, { ...design, carry: false })).not.toThrow();
});

it('excludes solo and isolated controls and sends each arm to its paired liquidity replay exactly once', () => {
  expect(cases).toHaveLength(248);
  expect(cases.every((d) => d.schedule.users > 1 && !d.schedule.isolated)).toBe(true);
  for (const mode of ['steady', 'spaced']) {
    const chosen = cases.filter((c) => c.mode === mode);
    expect(new Set(chosen.filter((c) => c.carry).map((c) => c.schedule.name)).size).toBe(58);
    expect(new Set(chosen.filter((c) => !c.carry).map((c) => c.schedule.name)).size).toBe(66);
    expect(chosen.filter((c) => c.schedule.primary)).toHaveLength(48);
  }
  for (let i = 0; i < 5; i++) runSpacing('out', i, 5);
  expect(io.ordinary).toHaveBeenCalledTimes(132);
  expect(io.persist).toHaveBeenCalledTimes(116);
  const order = Array.from({ length: 5 }, (_, i) => cases.filter((_, j) => j % 5 === i)).flat();
  const files = io.write.mock.calls.map(([path, body, opts], i) => {
    const design = order[i];
    expect(opts).toEqual({ flag: 'wx' });
    expect(JSON.parse(body)).toEqual({ ...design, outcomes: [], logs: [], decisions: empty });
    expect(path).toBe(
      'out/' + (design.carry ? 'carry' : 'ordinary') + '/' + design.mode + '/' + design.schedule.name + '.json'
    );
    return path;
  });
  expect(new Set(files).size).toBe(248);
});

it.each(['protocol', 'spacing'])('checks the %s seal before and after each shard', (name) => {
  expect(spacingManifest()).toBe(spacing);
  const source = io.read.getMockImplementation()!;
  const corrupt = () =>
    io.read.mockImplementation((path) => (path === folder + name + '.sha256' ? 'wrong' : source(path)));
  corrupt();
  expect(() => runSpacing('out', 0, 248)).toThrow();
  expect(io.panels).not.toHaveBeenCalled();
  io.read.mockImplementation(source);
  io.write.mockImplementationOnce(() => {
    corrupt();
  });
  expect(() => runSpacing('out', 0, 248)).toThrow();
  expect(io.write).toHaveBeenCalledOnce();
});

it('rejects invalid shards before accessing the loaders or files', () => {
  io.read.mockClear();
  for (const [part, count] of [
    [-1, 1],
    [1, 1],
    [0, 249],
    [1.5, 2],
    [0, 1.5],
    [NaN, 1],
  ])
    expect(() => runSpacing('out', part, count)).toThrow();
  expect(io.read).not.toHaveBeenCalled();
  expect(io.panels).not.toHaveBeenCalled();
  expect(io.mkdir).not.toHaveBeenCalled();
});
