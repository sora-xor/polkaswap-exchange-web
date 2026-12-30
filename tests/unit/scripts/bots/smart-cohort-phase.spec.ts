// @vitest-environment node
/** Fixed timing offsets on synthetic grant calendars. All external inputs and output paths are mocked. */
import { createHash } from 'node:crypto';
import { beforeEach, expect, it, vi } from 'vitest';
import type { QuantReplay } from '@/features/bot-trading/quant-loop';
import { cohortTime } from '../../../../scripts/bots/smart-cohort-clock';
import type { WalletLedger } from '../../../../scripts/bots/smart-cohort-ledger';
import { phaseComparison, phaseManifest, phaseReplay, runPhase } from '../../../../scripts/bots/smart-cohort-phase';
import { cohortSchedules, cohortStudy } from '../../../../scripts/bots/smart-cohort-study';
import { CASH, HOUR, HOURS, PRIOR, units, type Result } from '../../../../scripts/bots/smart-validation-replay';

type Data = Parameters<typeof phaseReplay>[1];
type Observation = { action: string; at: number; admitted: boolean; timing?: { action: string; from?: number } };
type Account = QuantReplay & { result: Result };
const io = vi.hoisted(() => ({
  mkdirSync: vi.fn(),
  readFileSync: vi.fn(),
  writeFileSync: vi.fn(),
  panels: vi.fn<() => Data>(),
  ledger: vi.fn<(work: (run: WalletLedger) => void) => void>(),
}));
vi.mock('node:fs', () => io);
vi.mock('../../../../scripts/bots/smart-cohort-panels', () => ({ cohortPanels: io.panels }));
vi.mock('../../../../scripts/bots/smart-cohort-ledger', () => ({ withCohortLedger: io.ledger }));
vi.mock('../../../../scripts/bots/smart-execution', () => ({ executionResult: (a: Account) => a.result }));
vi.mock('../../../../scripts/bots/smart-validation-replay', async () => {
  const { fromCodec, toCodec } = await import('@/features/bot-trading/amounts');
  return {
    HOUR: 3600000,
    HOURS: 336,
    PRIOR: 502,
    CASH: {
      cash: 0n,
      marked: 0n,
      drawdown: 0n,
      fees: 0n,
      fills: 0,
      failures: 0,
      losses: 0,
      unsold: false,
      pending: false,
    },
    units: (s: string) => (s.startsWith('-') ? -BigInt(toCodec(s.slice(1), 18)) : BigInt(toCodec(s, 18))),
    xor: (n: bigint) => (n < 0n ? '-' : '') + fromCodec(String(n < 0n ? -n : n), 18),
  };
});
beforeEach(() => {
  vi.resetAllMocks();
});

/** Supply independent expected totals for the study to reconcile with exact signed orders. */
function account(result: Partial<Result> = {}): Account {
  return {
    fills: [],
    failedFills: [],
    trades: 0,
    returnPercent: '0',
    drawdownPercent: '0',
    equity: [],
    maxImpactPercent: '0',
    result: { ...CASH, ...result },
  };
}

const schedules = cohortSchedules();
const primary = schedules.find((s) => s.primary && s.users === 5)!;
const daily = schedules.find((s) => s.calendar === 'daily')!;
const quarter = schedules.find((s) => s.calendar === 'quarter' && s.profile === 'q15' && s.users === 5)!;
const start = 600 * HOUR;
const next = start + HOURS * HOUR;
const x = units('100'),
  t = units('202');

/** Two disjoint grants, a refused middle launch, and a quarter tape only for the last grant. */
function calendar(): Data {
  const grant = (startMs: number, phase: number) => ({
    startMs,
    phase,
    panel: 'recent',
    check: { impactLimit: 5, ...(phase && { rejection: 'synthetic' }) },
    market: {
      timestamps: Array.from({ length: PRIOR + HOURS }, (_, i) => startMs + (i - PRIOR) * HOUR),
      xorReserves: Array<bigint>(PRIOR + HOURS).fill(x),
      tokenReserves: Array<bigint>(PRIOR + HOURS).fill(t),
    },
  });
  const latest = grant(next, 0);
  const pools = new Map<number, [bigint, bigint]>();
  for (let i = 0; i <= 4 * (HOURS - 1); i++) pools.set(next + (i * HOUR) / 4, [x, t]);
  return {
    latest,
    grants: [grant(start, 0), grant(start + 24 * HOUR, 1), latest],
    pools,
    rates: { sellSwapFeePercent: '0.3' },
    strategy: {},
  } as unknown as Data;
}

/** Capture policy-visible offsets. A final quote exactly on the last book can sign, but never settle. */
function probe(samples: number[][] = [], extra: Observation[] = []): WalletLedger {
  return function* (market, _strategy, from, to, _costs, _prefix, _preview, opts): ReturnType<WalletLedger> {
    const { cohortOffset, observePatience } = opts as typeof opts & { observePatience?: (event: Observation) => void };
    const first = market.timestamps[from],
      last = market.timestamps[to - 1];
    const offsets = [first, first + HOUR, first + 8 * HOUR, last].map(cohortOffset);
    samples.push(offsets);
    const at = first + offsets[0];
    yield { kind: 'quote', at };
    const watch = { action: 'opening', at, admitted: false, timing: { action: 'watch' } };
    observePatience?.(watch);
    observePatience?.({ ...watch, action: 'sale' });
    observePatience?.({ ...watch, timing: undefined });
    observePatience?.({ ...watch, admitted: true });
    if (offsets[0] === offsets[1]) {
      for (const admitted of [true, false])
        observePatience?.({
          action: 'opening',
          at: at + HOUR,
          admitted,
          timing: { action: 'confirmed', from: at },
        });
      observePatience?.({
        action: 'opening',
        at: at + HOUR,
        admitted: false,
        timing: { action: 'rejected', from: at },
      });
    }
    for (const event of extra) observePatience?.(event);
    if (offsets[3]) return account();
    yield { kind: 'quote', at: last };
    const receipt = yield {
      kind: 'order',
      at: last,
      side: 'buy',
      input: units('1'),
      fee: units('0.1'),
      minimum: units('1.99'),
      sold: 0n,
    };
    expect(receipt).toBeUndefined();
    return account({ pending: true });
  };
}

it.each(['sync', 'spread', 'fixed'] as const)('binds each %s offset to the correct wallet, grant and close', (mode) => {
  const samples: number[][] = [];
  const { outcomes, decisions } = phaseReplay(probe(samples), calendar(), primary, mode);
  const expected = [start, next].flatMap((open) =>
    Array.from({ length: primary.users }, (_, wallet) =>
      [0, 1, 8, HOURS - 1].map(
        (h) =>
          cohortTime(
            primary.profile,
            mode === 'sync' ? 'sync' : 'spread',
            primary.seed,
            wallet,
            mode === 'fixed' ? open : open + h * HOUR
          ).offsetMs
      )
    )
  );
  expect(samples).toEqual(expected);
  expect(outcomes.map((g) => g.startMs)).toEqual([start, next]);
  expect(outcomes.flatMap((g) => g.rows).every((r) => r.arm === mode)).toBe(true);
  const compared = expected.filter(([a, b]) => a === b).length;
  expect(decisions).toEqual({
    offers: 2 * expected.length + 3 * compared,
    watched: expected.length,
    compared: 3 * compared,
    confirmed: 2 * compared,
    admittedAfterConfirmation: compared,
  });
  if (mode === 'fixed') {
    expect(compared).toBe(10);
    expect(samples.slice(0, 5)).not.toEqual(samples.slice(5));
    expect(new Set(samples.map((r) => r[0])).size).toBeGreaterThan(1);
  }
});

it('keeps rejected allocations in the daily calendar and scores only the last grant at quarter resolution', () => {
  const data = calendar();
  const all = phaseReplay(probe(), data, daily, 'fixed');
  expect(all.outcomes.map((g) => g.startMs)).toEqual([start, start + 24 * HOUR, next]);
  expect(all.outcomes[1].rows).toHaveLength(5);
  expect(all.outcomes[1].rows.every((r) => r.arm === 'fixed' && !r.accepted && r.cashXor === '0')).toBe(true);
  expect(all.decisions.watched).toBe(10);
  const recent = phaseReplay(probe(), data, quarter, 'fixed');
  expect(recent.outcomes.map((g) => g.startMs)).toEqual([next]);
  expect(recent.decisions.watched).toBe(5);
});

it('rejects missing confirmation origins and comparisons even one millisecond off the hourly interval', () => {
  for (const timing of [
    { action: 'confirmed' },
    { action: 'confirmed', from: start + 1 },
    { action: 'rejected', from: start - 1 },
  ]) {
    const run = probe([], [{ action: 'opening', at: start + HOUR, admitted: false, timing }]);
    expect(() => phaseReplay(run, calendar(), primary, 'sync')).toThrow();
  }
});

it('reproduces complete primary rows and pending signatures before pairing the two comparisons', () => {
  const data = calendar();
  const prior = cohortStudy(probe(), data, primary);
  const original = structuredClone(prior);
  const result = phaseComparison(probe(), data, primary, prior);
  expect(prior).toEqual(original);
  expect(result.vsSync.decisions).toEqual(result.fixed.decisions);
  expect(result.vsSpread.decisions!.confirmed).toBeLessThan(result.fixed.decisions.confirmed);
  for (const [arm, outcome] of [
    ['sync', result.vsSync],
    ['spread', result.vsSpread],
  ] as const) {
    expect(outcome.summary.baseline.arm).toBe(arm);
    expect(outcome.summary.candidate.arm).toBe('fixed');
    expect(outcome.summary.cash).toMatchObject({ grants: 2, wallets: 10, ties: 2 });
  }
  expect(result.vsSync.summary.baseline.pending).toBe(10);
  prior.sync[0].traces[0].due++;
  expect(() => phaseComparison(probe(), data, primary, prior)).toThrow();
  original.spread[0].rows[0].feesXor = '0.1';
  expect(() => phaseComparison(probe(), data, primary, original)).toThrow();
  expect(() => phaseComparison(probe(), data, { ...primary, seed: 99 }, original)).toThrow();
});

it('reuses both secondary baseline outcomes without manufacturing new confirmation counts', () => {
  const data = calendar();
  const prior = cohortStudy(probe(), data, daily);
  const calls: number[][] = [];
  const result = phaseComparison(probe(calls), data, daily, prior);
  expect(calls).toHaveLength(10);
  expect(result.vsSync.decisions).toBeNull();
  expect(result.vsSpread.decisions).toBeNull();
  expect(result.vsSync.summary.candidate.refusedGrants).toBe(1);
  expect(result.vsSpread.summary.baseline.arm).toBe('spread');
  expect(result.fixed.decisions.admittedAfterConfirmation).toBe(10);
});

const files = [
  'docs/reports/smart-cohort/protocol.sha256',
  'docs/reports/smart-cohort/phase.md',
  'scripts/bots/smart-cohort-phase.ts',
];
const seal = 'docs/reports/smart-cohort/phase.sha256';

/** Resolve the test's three synthetic inputs in memory and reject any attempt to read other files. */
function virtualFiles() {
  const virtual = new Map(files.map((file, i) => [file, 'synthetic input ' + i + '\n']));
  const hash = files
    .map((file) => createHash('sha256').update(virtual.get(file)!).digest('hex') + '  ' + file + '\n')
    .join('');
  virtual.set(seal, hash);
  io.readFileSync.mockImplementation((file: string) => {
    if (!virtual.has(file)) throw new Error('Unexpected file ' + file);
    return virtual.get(file);
  });
  return { virtual, hash };
}

it('validates partition bounds and the independent phase seal before initializing accounts', () => {
  for (const [part, count] of [
    [-1, 2],
    [2, 2],
    [0.5, 1],
    [0, 0],
    [0, 1.5],
    [0, schedules.length + 1],
  ])
    expect(() => runPhase('old', 'new', part, count)).toThrow();
  expect(io.readFileSync).not.toHaveBeenCalled();
  const { virtual, hash } = virtualFiles();
  expect(phaseManifest()).toBe(hash);
  expect(io.readFileSync.mock.calls.map(([path]) => path)).toEqual(files);
  virtual.set(files[1], 'modified');
  expect(() => runPhase('old', 'new')).toThrow();
  expect(io.mkdirSync).not.toHaveBeenCalled();
  expect(io.panels).not.toHaveBeenCalled();
  expect(io.ledger).not.toHaveBeenCalled();
});

it('writes only the selected full schedule with exclusive creation and checks the seal again after scoring', () => {
  const { virtual } = virtualFiles();
  const data = calendar();
  const prior = cohortStudy(probe(), data, primary);
  const expected = phaseComparison(probe(), data, primary, prior);
  const file = primary.name + '.json';
  virtual.set('old/' + file, JSON.stringify(prior));
  io.panels.mockReturnValue(data);
  io.ledger.mockImplementation((work) => work(probe()));
  const run = () => runPhase('old', 'new', schedules.indexOf(primary), schedules.length);
  run();
  expect(io.writeFileSync).toHaveBeenCalledExactlyOnceWith('new/' + file, JSON.stringify(expected, null, 2) + '\n', {
    flag: 'wx',
  });
  expect(io.readFileSync.mock.calls.filter(([path]) => path === seal)).toHaveLength(2);
  io.writeFileSync.mockImplementationOnce(() => {
    virtual.set(files[0], 'changed during scoring');
  });
  expect(run).toThrow();
});
