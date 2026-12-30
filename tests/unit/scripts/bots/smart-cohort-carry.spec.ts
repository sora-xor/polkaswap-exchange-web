// @vitest-environment node
/** Exercise the frozen queue patch with synthetic reserves. Only static sources and manifests are read. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { beforeEach, expect, it, vi } from 'vitest';
import { shareBook, type Participant, type TimedBook } from '../../../../scripts/bots/smart-cohort-book';
import { carryManifest, carryStudy, runCarry, withCarryReplay } from '../../../../scripts/bots/smart-cohort-carry';
import type { WalletLedger } from '../../../../scripts/bots/smart-cohort-ledger';
import { cohortSchedules } from '../../../../scripts/bots/smart-cohort-study';

type Play = Parameters<typeof carryStudy>[0];
type Data = Parameters<Play>[1];
type Mode = Parameters<Play>[3];
const io = vi.hoisted(() => ({
  replay: vi.fn<Play>(),
  panels: vi.fn<() => Data>(),
  ledger: vi.fn<(work: (run: WalletLedger) => void) => void>(),
  mkdir: vi.fn(),
  write: vi.fn(),
}));
vi.mock('node:fs', async (load) => ({
  ...(await load<typeof import('node:fs')>()),
  symlinkSync: vi.fn(),
  mkdirSync: io.mkdir,
  writeFileSync: io.write,
}));
// Omit the private tree's market adapter links and inject synthetic accounts at the phase boundary.
vi.mock('node:module', async (load) => {
  const original = await load<typeof import('node:module')>();
  return {
    ...original,
    createRequire: (url: string) => {
      const requireFile = original.createRequire(url);
      return (file: string) => {
        if (file.endsWith('/smart-cohort-phase.ts')) return { phaseReplay: io.replay };
        if (file.endsWith('/smart-cohort-book.ts')) return requireFile(file);
        throw new Error('Unexpected dependency ' + file);
      };
    },
  };
});
vi.mock('../../../../scripts/bots/smart-cohort-panels', () => ({ cohortPanels: io.panels }));
vi.mock('../../../../scripts/bots/smart-cohort-ledger', () => ({ withCohortLedger: io.ledger }));
vi.mock('../../../../scripts/bots/smart-execution', () => ({ executionResult: vi.fn() }));
vi.mock('../../../../scripts/bots/smart-validation-replay', async () => {
  const { fromCodec, toCodec } = await import('@/features/bot-trading/amounts');
  return {
    HOUR: 3600000,
    units: (s: string) => (s.startsWith('-') ? -BigInt(toCodec(s.slice(1), 18)) : BigInt(toCodec(s, 18))),
    xor: (n: bigint) => (n < 0n ? '-' : '') + fromCodec(String(n < 0n ? -n : n), 18),
  };
});
beforeEach(() => {
  vi.resetAllMocks();
});

const hour = 3600000,
  start = 12 * hour;
const pool = Object.freeze({ x: 1000000n, t: 1000000n });
const once = { x: 1050000n, t: 952381n },
  twice = { x: 1100000n, t: 909091n };
const tape: Parameters<typeof shareBook>[1] = {
  start,
  step: hour,
  depth: 100,
  haircut: 50,
  sellRate: 0n,
  books: [pool, { ...pool }, { ...pool }, { ...pool }, { ...pool }],
};
const prompt = (wallet: number) => ({ delayMs: 0, priority: wallet });

/** Sign the current credit after a 50 bp haircut, or return the visible quote unchanged. */
function* wallet(at: number, side: 'buy' | 'sell' | 'watch' = 'buy', sold = 0n): Participant<TimedBook> {
  const q = yield { kind: 'quote', at };
  assert(q && q.at === at);
  if (side !== 'watch') {
    const input = 50000n;
    const gross =
      side === 'buy' ? (input * q.t) / (q.x + input) : (input * ((q.x * q.t) / (q.t + sold))) / (q.t + sold + input);
    yield { kind: 'order', at, side, input, minimum: (gross * 995n) / 1000n, fee: 17n, sold };
  }
  return q;
}

it('binds the carry patch, implementation, plan and prior phase manifest to the frozen seal', () => {
  const manifest = carryManifest();
  expect(manifest).toBe(readFileSync('docs/reports/smart-cohort/carry.sha256', 'utf8'));
  expect(
    manifest
      .trimEnd()
      .split('\n')
      .map((line) => line.slice(66))
  ).toEqual([
    'docs/reports/smart-cohort/phase.sha256',
    'docs/reports/smart-cohort/carry.md',
    'scripts/bots/smart-cohort-carry.patch',
    'scripts/bots/smart-cohort-carry.ts',
  ]);
});

it('preserves cumulative fills across identical books without changing the original queue', () => {
  const actors = () => [wallet(start), wallet(start + hour), wallet(start + 4 * hour, 'watch')];
  const saved = structuredClone(tape);
  const result = withCarryReplay((_, queue) => queue(actors(), tape, prompt));
  expect(result.accounts.map(({ x, t }) => ({ x, t }))).toEqual([pool, once, twice]);
  expect(result.receipts.map((r) => [r.output, r.collision, r.collisionMiss])).toEqual([
    ['47380', false, false],
    ['43073', false, false],
  ]);
  expect(shareBook(actors(), tape, prompt).receipts.map((r) => r.output)).toEqual(['47380', '47380']);
  expect(tape).toEqual(saved);
  expect(io.replay).not.toHaveBeenCalled();
});

it('attributes a delayed collision across unchanged snapshots without applying the failed input', () => {
  const result = withCarryReplay((_, queue) =>
    queue([wallet(start), wallet(start), wallet(start + hour, 'watch')], tape, (wallet) => ({
      priority: wallet,
      delayMs: wallet === 1 ? hour : 0,
    }))
  );
  expect(result.receipts[1]).toMatchObject({
    due: start + hour,
    status: 'failed',
    output: null,
    collision: true,
    collisionMiss: true,
    quoteX: String(pool.x),
    inclusionX: String(once.x),
    inclusionT: String(once.t),
  });
  expect(result.accounts[2]).toEqual({ ...once, at: start + hour });
});

it('resets after either reserve changes and returns, even when no wallet observes the intervening book', () => {
  withCarryReplay((_, queue) => {
    for (const changed of [
      { ...pool, x: pool.x + 1n },
      { ...pool, t: pool.t + 1n },
    ]) {
      const books = [pool, pool, changed, pool, pool];
      const { accounts, receipts } = queue(
        [wallet(start), wallet(start), wallet(start + hour, 'watch')],
        { ...tape, step: hour / 4, books },
        (wallet) => ({ priority: wallet, delayMs: wallet === 1 ? hour : 0 })
      );
      expect(receipts[1]).toMatchObject({ status: 'filled', output: '47380', collision: false, collisionMiss: false });
      expect(accounts[2]).toEqual({ ...once, at: start + hour });
      const observed = queue(
        [wallet(start), wallet(start + 2 * hour, 'watch'), wallet(start + 4 * hour, 'watch')],
        { ...tape, books },
        prompt
      );
      expect(observed.accounts[1]).toEqual({ ...changed, at: start + 2 * hour });
      expect(observed.accounts[2]).toEqual({ ...pool, at: start + 4 * hour });
    }
  });
});

it('refuses private split depletion while permitting an ordinary full sale on the carried book', () => {
  withCarryReplay((_, queue) => {
    expect(() => queue([wallet(start), wallet(start + hour, 'sell', 1n)], tape, prompt)).toThrow(
      'Cannot apply private split depletion'
    );
    const result = queue([wallet(start), wallet(start + hour, 'sell')], tape, prompt);
    expect(result.receipts[1]).toMatchObject({
      status: 'filled',
      quoteX: String(once.x),
      quoteT: String(once.t),
      sold: '0',
    });
  });
});

const selected = cohortSchedules().filter(
  (s) => s.primary || s.isolated || s.calendar === 'daily' || (s.calendar === 'quarter' && s.users === 5)
);
const data = {} as Data;
const run: WalletLedger = () => {
  throw new Error('Unexpected wallet dispatch');
};

/** One closed cycle per wallet with independently assigned cash for each timing policy. */
const synthetic: Play = (_run, _data, s, arm) => {
  const cashXor = arm === 'sync' ? '0.01' : arm === 'spread' ? '0.02' : '0.03';
  const rows = Array.from({ length: s.users }, (_, wallet) => ({
    scenario: s.name,
    arm,
    panel: 'synthetic',
    phase: 0,
    startMs: start,
    wallet,
    accepted: true,
    cashXor,
    markedXor: cashXor,
    feesXor: '0.1',
    drawdownBps: 25,
    fills: 2,
    failures: 0,
    open: false,
    pending: false,
    cycles: 1,
    failedBuys: 0,
    failedSales: 0,
    collisions: 0,
    collisionMisses: 0,
  }));
  return {
    decisions: { offers: 0, watched: 0, compared: 0, confirmed: 0, admittedAfterConfirmation: 0 },
    outcomes: [{ startMs: start, rows, traces: [] }],
  };
};

it('pairs both alternatives against synchronized wallets with fresh accounts for each arm', () => {
  const play = vi.fn(synthetic);
  const result = carryStudy(play, run, data, selected[0]);
  expect(play.mock.calls.map((args) => args[3])).toEqual(['sync', 'spread', 'fixed']);
  expect(result.spreadVsSync.delta.meanCashXor).toBe('0.01');
  expect(result.fixedVsSync.delta.meanCashXor).toBe('0.02');
  expect(result.sync.outcomes[0].rows[0].cashXor).toBe('0.01');
});

it.each(['sync', 'spread', 'fixed'] as const)(
  'rejects a partial sale in the %s ledger even without another signature',
  (mode: Mode) => {
    const play: Play = (...args) => {
      const result = synthetic(...args);
      if (args[3] === mode) Object.assign(result.outcomes[0].rows[0], { cycles: 0, fills: 2, open: true });
      return result;
    };
    expect(() => carryStudy(play, run, data, selected[0])).toThrow('Unexpected partial sale under persistence');
  }
);

it('checks shard bounds before loading inputs and writes only the selected full schedules', () => {
  expect(selected).toHaveLength(60);
  for (const [part, count] of [
    [-1, 60],
    [60, 60],
    [0, 61],
    [0, 0],
    [0.5, 2],
    [0, 1.5],
  ])
    expect(() => runCarry('virtual', part, count)).toThrow();
  expect(io.mkdir).not.toHaveBeenCalled();
  expect(io.panels).not.toHaveBeenCalled();
  io.panels.mockReturnValue(data);
  io.ledger.mockImplementation((work) => work(run));
  io.replay.mockImplementation(synthetic);
  runCarry('virtual', 4, 30);
  expect(io.replay).toHaveBeenCalledTimes(6);
  expect(io.write).toHaveBeenCalledTimes(2);
  for (const [i, s] of [selected[4], selected[34]].entries()) {
    const [path, content, opts] = io.write.mock.calls[i];
    expect(path).toBe('virtual/' + s.name + '.json');
    expect(opts).toEqual({ flag: 'wx' });
    expect(JSON.parse(content)).toEqual(carryStudy(synthetic, run, data, s));
  }
});
